import path from 'node:path';
import { rolldown } from 'rolldown';
import { dts } from 'rolldown-plugin-dts';

import {
  CONSUMER_COMPILER_OPTIONS,
  NUXT_TYPE_CHECK,
  SOURCE_ROOT,
} from '../defaults.js';
import { isRecord } from '../is-record.js';
import { BuildPathGuard } from '../no-build-paths.js';
import { WarningPolicy } from '../warning-policy.js';
import { AssetDeclarations } from './asset-declarations.js';
import { DeclarationFinisher } from './rendered.js';
import { SelfReference } from './self-reference.js';
import { TypeCheckReport } from './type-check-report.js';
import { TypeChecker } from './type-checker.js';
import type { TypeCheck } from '../defaults.js';
import type { Matcher } from '../matchers.js';
import type { TypeCheckWarn } from './type-check-report.js';
import type { CompilerOverrides } from './type-checker.js';
import type { RolldownBuild, RolldownPlugin } from 'rolldown';

/** Options of the bundled declaration step. */
export interface BundledTypesOptions {
  readonly root: string;
  readonly entry: Readonly<Record<string, string>>;
  readonly tsconfig: string;
  readonly external: readonly Matcher[];
  /** JS extensions the declarations sit next to: `.mjs` gives `.d.mts`, `.js` gives `.d.ts`. */
  readonly exts: readonly string[];
  readonly outDir: string;
  /** Resolve every declaration eagerly (needed when a plugin generates modules the declaration step must see). */
  readonly eager?: boolean;
  /** Same allow-list as the JS build: a declaration warning fails the build unless its code is listed. */
  readonly allowWarnings?: readonly string[];
  /** Extra rolldown plugins that run before the declaration step. */
  readonly plugins?: readonly RolldownPlugin[];
  /** Hand `tsconfig` to rolldown too, instead of letting it discover the nearest one next to each file. */
  readonly pinTsconfig?: boolean;
  /** Pattern for shared declaration chunks, per extension (default `[name]-[hash]<ext>`). */
  readonly chunkFileNames?: (extension: string) => string;
  /** Write a `.d.mts.map` (`.d.ts.map`, ...) next to each declaration file (default on). */
  readonly sourcemap?: boolean;
  /** Compiler options over the tsconfig's own (and over {@link CONSUMER_COMPILER_OPTIONS}). */
  readonly compilerOptions?: CompilerOverrides;
  /** The source root, relative to `root` (default `src`). */
  readonly sourceRoot?: string;
  /** How the sources and the written declarations are type-checked (default `strict`). */
  readonly typeCheck?: TypeCheck;
  /** Where `typeCheck: "warn"` reports the type errors (default the console). */
  readonly warn?: TypeCheckWarn;
}

/**
 * One bundled declaration file per entry and extension, written with `rolldown-plugin-dts` (the
 * engine `tsdown` uses). The sources are type-checked first and the written entry declarations
 * after, as a consumer reads them; `typeCheck` relaxes both, and the declarations are written
 * either way. A package that imports its own name has the self-reference mapped to its sources.
 */
export class BundledDeclarations {
  /**
   * @param options - The step's options.
   */
  public constructor(private readonly options: BundledTypesOptions) {}

  /**
   * `a` and `b` (compiler options over a tsconfig's) as one: `b` wins, except that `paths` (which
   * replace the tsconfig's wholesale) are merged.
   *
   * @param a - The first options.
   * @param b - The options that win.
   * @returns Both.
   */
  public static merged(
    a: CompilerOverrides = {},
    b: CompilerOverrides = {},
  ): CompilerOverrides {
    const paths = {
      ...(isRecord(a.paths) ? a.paths : {}),
      ...(isRecord(b.paths) ? b.paths : {}),
    };
    return { ...a, ...b, ...(Object.keys(paths).length > 0 ? { paths } : {}) };
  }

  /**
   * Checks the sources, writes the declarations and checks what was written.
   *
   * @returns Nothing once written.
   * @throws {Error} On a type error under `strict`, or a declaration warning not allowed.
   */
  public async emit(): Promise<void> {
    const o = this.options;
    const sourceRoot = o.sourceRoot ?? SOURCE_ROOT;
    const selfReference = await new SelfReference(
      o.root,
      o.outDir,
      path.resolve(o.root, sourceRoot),
      o.tsconfig,
      o.entry,
    ).options();
    const compilerOptions = BundledDeclarations.merged(
      selfReference.compilerOptions,
      o.compilerOptions,
    );
    const typeCheck = o.typeCheck ?? NUXT_TYPE_CHECK;
    const report = new TypeCheckReport(typeCheck, o.warn);
    const checker = new TypeChecker(o.root, o.tsconfig, compilerOptions);
    const sourceErrors =
      typeCheck === 'off' ? [] : await checker.sourceErrors(sourceRoot);
    if (sourceErrors.length > 0) {
      report.report(
        `declarations: ${sourceErrors.length} type error(s):\n${sourceErrors.join('\n')}`,
      );
    }
    const bundle = await this.bundle(compilerOptions);
    const written = await o.exts.reduce<Promise<readonly string[]>>(
      async (previous, extension) => [
        ...(await previous),
        ...(await this.write(bundle, extension)),
      ],
      Promise.resolve([]),
    );
    await bundle.close();
    const errors =
      typeCheck === 'off'
        ? []
        : await checker.declarationErrors(o.outDir, written);
    if (errors.length > 0) {
      report.report(
        `declarations: the written declarations have ${errors.length} type error(s):\n${errors.join('\n')}`,
      );
    }
  }

  /**
   * The declaration bundle of the entries.
   *
   * @param compilerOptions - The compiler options the declarations are emitted under.
   * @returns The bundle, not written yet.
   */
  private async bundle(
    compilerOptions: CompilerOverrides,
  ): Promise<RolldownBuild> {
    const o = this.options;
    return rolldown({
      input: { ...o.entry },
      cwd: o.root,
      ...(o.pinTsconfig ? { tsconfig: o.tsconfig } : {}),
      external: [...o.external],
      plugins: [
        ...(o.plugins ?? []),
        AssetDeclarations.plugin(),
        BuildPathGuard.plugin(() => o.root) as RolldownPlugin,
        new DeclarationFinisher().plugin(),
        dts({
          emitDtsOnly: true,
          tsconfig: o.tsconfig,
          sourcemap: o.sourcemap ?? true,
          compilerOptions: { ...CONSUMER_COMPILER_OPTIONS, ...compilerOptions },
          ...(o.eager ? { eager: true } : {}),
          // eslint-disable-next-line unicorn/no-keyword-prefix -- the rolldown-plugin-dts option is named by the library
          newContext: true,
        }),
      ],
      onLog: WarningPolicy.declarationLog(o.allowWarnings ?? []),
    });
  }

  /**
   * Writes the bundle's declarations for one JS extension. Shared chunks keep their real export
   * names: mangled ones would be what editors show for every type that crosses a chunk boundary.
   *
   * @param bundle - The declaration bundle.
   * @param extension - The JS extension the declarations sit next to.
   * @returns The entry declaration files written.
   */
  private async write(
    bundle: RolldownBuild,
    extension: string,
  ): Promise<readonly string[]> {
    const o = this.options;
    const { output } = await bundle.write({
      dir: o.outDir,
      format: 'es',
      entryFileNames: `[name]${extension}`,
      chunkFileNames:
        o.chunkFileNames?.(extension) ?? `[name]-[hash]${extension}`,
      sourcemap: o.sourcemap ?? true,
      minifyInternalExports: false,
    });
    return output.flatMap((file) =>
      file.type === 'chunk' && file.isEntry
        ? [path.join(o.outDir, file.fileName)]
        : [],
    );
  }
}
