import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { RUNTIME_OUT_DIR, SOURCE_ROOT } from './defaults.js';
import { TsconfigChain } from './nuxt-tsconfig.js';
import { OutsideSources } from './outside-sources.js';
import { DeclarationEmit } from './declaration-emit.js';
import { RuntimeDeclarations } from './runtime-declarations.js';
import { RuntimeDirectory } from './runtime-directory.js';
import { RuntimeImporters, SCRIPT_RE } from './runtime-importers.js';
import { SassCompiler } from './sass.js';
import { ScriptTranspiler } from './script-transpiler.js';
import { DECLARATION_RE, SASS_RE, SourceFile } from './source-files.js';
import { SpecifierRewriter } from './specifier-rewriter.js';
import { SfcTransformer } from './vue-sfc.js';
import type { TypeCheck } from './defaults.js';
import type { TypeCheckWarn } from './declarations/type-check-report.js';
import type { SpecifierScope } from './specifier-rewriter.js';
import type { TranspiledDirectory } from './transpiled-directories.js';

/** What the per-file runtime build needs to know. */
export interface RuntimeOptions {
  readonly root: string;
  /** Bundled entries by output name, files absolute. */
  readonly entry: Readonly<Record<string, string>>;
  readonly runtimeDir: string;
  /** Extra globs (relative to the runtime directory) of files to leave out. */
  readonly exclude: readonly string[];
  readonly extension: string;
  /** Emit the runtime's declarations (and require a tsconfig to type it with). */
  readonly dts: boolean;
  /** The module's tsconfig, as given. */
  readonly tsconfig?: string;
  readonly outDir: string;
  /** The directory under `outDir` the tree is written to (default `runtime`). */
  readonly outSubdir?: string;
  /** The other trees written under `outDir`: a file one of them writes is imported where it is written. */
  readonly siblings?: readonly TranspiledDirectory[];
  /** How the runtime declarations' unresolved imports are reported (default `strict`). */
  readonly typeCheck?: TypeCheck;
  /** Where `typeCheck: "warn"` reports them. */
  readonly warn?: TypeCheckWarn;
  /** The directory holding the module's sources (absolute; `src` under `root` by default). */
  readonly sourceRoot?: string;
}

/**
 * Writes the runtime directory file by file into `<outDir>/runtime`, like `mkdist` (what
 * `nuxt-module-build` runs for it): scripts transpiled (never bundled: the consuming Nuxt app
 * compiles them) with their imports given explicit extensions, `.vue` files with their TypeScript
 * stripped and their Sass compiled, Sass stylesheets compiled to CSS (partials skipped),
 * hand-written declarations shipped with their imports rewritten, everything else copied; the
 * sources the runtime imports from outside its directory next to the entries; then, with `dts`,
 * the declarations, with those of the outside sources only they import.
 */
export class RuntimeBuild {
  /**
   * @param options - What the build needs to know.
   */
  public constructor(private readonly options: RuntimeOptions) {}

  /**
   * Builds the runtime.
   *
   * @returns Nothing once every file is written.
   * @throws {Error} When a file cannot be transpiled, compiled or declared.
   */
  public async write(): Promise<void> {
    const o = this.options;
    const out = path.join(o.outDir, o.outSubdir ?? RUNTIME_OUT_DIR);
    const shipped = await new RuntimeDirectory(o.runtimeDir).files(o.exclude);
    const files = shipped.filter((file) => !new SourceFile(file).isSassPartial);
    await rm(out, { recursive: true, force: true });
    const tsconfig = await new TsconfigChain(o.root, o.tsconfig).optional(
      o.dts,
    );
    const transpiler = new ScriptTranspiler(tsconfig);
    const importers = await new RuntimeImporters(o.root, transpiler).read(
      files
        .filter((file) => !DECLARATION_RE.test(file))
        .map((file) => path.join(o.runtimeDir, file)),
    );
    const sources = new OutsideSources(
      {
        ...o,
        sourceRoot: o.sourceRoot ?? path.join(o.root, SOURCE_ROOT),
        siblings: (o.siblings ?? []).map((tree) => tree.directory),
      },
      transpiler,
    );
    const outside = await sources.collect(importers);
    const scope: SpecifierScope = {
      runtimeDir: o.runtimeDir,
      out: o.outSubdir ?? RUNTIME_OUT_DIR,
      siblings: o.siblings,
      entries: {
        ...outside,
        ...Object.fromEntries(
          Object.entries(o.entry).map(([name, file]) => [
            file,
            `${name}${o.extension}`,
          ]),
        ),
      },
    };
    const rewriter = new SpecifierRewriter(scope);
    await files.reduce<Promise<void>>(async (previous, relativeFile) => {
      await previous;
      await this.writeRuntimeFile(relativeFile, out, tsconfig, rewriter);
    }, Promise.resolve());
    await Object.entries(outside).reduce<Promise<void>>(
      async (previous, [from, name]) => {
        await previous;
        const destination = path.join(o.outDir, name);
        await mkdir(path.dirname(destination), { recursive: true });
        const code = await new ScriptTranspiler(tsconfig).transpile(from);
        await writeFile(destination, await rewriter.imports(code, from));
      },
      Promise.resolve(),
    );
    if (o.dts) {
      await new RuntimeDeclarations({ ...o, scope, outside: sources }).emit(
        [
          ...files
            .filter(
              (file) => !DECLARATION_RE.test(file) && SCRIPT_RE.test(file),
            )
            .map((file) => path.join(o.runtimeDir, file)),
          ...Object.keys(outside),
        ],
        files
          .filter((file) => file.endsWith('.vue'))
          .map((file) => path.join(o.runtimeDir, file)),
      );
    }
  }

  /**
   * Writes one runtime file by its kind.
   *
   * @param relativeFile - The file, relative to the runtime directory.
   * @param out - The runtime's output directory.
   * @param tsconfig - The module's tsconfig, when it has one.
   * @param rewriter - Rewrites the file's specifiers.
   * @returns Nothing once it is written.
   */
  private async writeRuntimeFile(
    relativeFile: string,
    out: string,
    tsconfig: string | undefined,
    rewriter: SpecifierRewriter,
  ): Promise<void> {
    const { root, runtimeDir } = this.options;
    const from = path.join(runtimeDir, relativeFile);
    const destination = path.join(out, new SourceFile(relativeFile).outName);
    await mkdir(path.dirname(destination), { recursive: true });
    if (DECLARATION_RE.test(relativeFile)) {
      const declaration = await rewriter.declarationImports(
        await readFile(from, 'utf8'),
        from,
      );
      await writeFile(
        destination,
        await DeclarationEmit.nuxtAppAliases(declaration),
      );
    } else if (SCRIPT_RE.test(relativeFile)) {
      const code = await new ScriptTranspiler(tsconfig).transpile(from);
      await writeFile(destination, await rewriter.imports(code, from));
    } else if (SASS_RE.test(relativeFile)) {
      await writeFile(
        destination,
        await new SassCompiler(root).compile(from, false),
      );
    } else if (relativeFile.endsWith('.vue')) {
      await writeFile(
        destination,
        await new SfcTransformer(root).transform(from, relativeFile),
      );
    } else {
      await writeFile(destination, await readFile(from));
    }
  }
}
