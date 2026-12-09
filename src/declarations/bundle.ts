import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { rolldown } from 'rolldown';
import { dts } from 'rolldown-plugin-dts';

import {
  COMMONJS_EXTENSION,
  NUXT_TYPE_CHECK,
  SOURCE_ROOT,
} from '../defaults.js';
import { EntryExternals } from '../entry-externals.js';
import { isRecord } from '../is-record.js';
import { BuildPathGuard } from '../no-build-paths.js';
import { PackageResolver } from '../resolve.js';
import { DECLARATION_RE } from '../source-files.js';
import { Tsconfig } from '../tsconfig.js';
import { walk } from '../walk.js';
import { WarningPolicy } from '../warning-policy.js';
import { AssetDeclarations } from './asset-declarations.js';
import { CommonjsDefault } from './commonjs-default.js';
import { DeclarationFinisher } from './rendered.js';
import { SelfReference } from './self-reference.js';
import { TypeCheckReport } from './type-check-report.js';
import { TypeChecker } from './type-checker.js';
import type { BundledTypesOptions } from './bundled-types-options.js';
import type { CompilerOverrides } from './type-checker.js';
import type { RolldownBuild, RolldownPlugin } from 'rolldown';

export type { BundledTypesOptions } from './bundled-types-options.js';

/** A declaration the bundle writes, or its source map. */
const DECLARATION_OUTPUT_RE = /\.d\.[cm]?ts(?:\.map)?$/u;

/**
 * One bundled declaration file per entry and extension, written with `rolldown-plugin-dts` (the
 * engine `tsdown` uses). The sources are type-checked first and the written entry declarations
 * after, as a consumer reads them, with every declaration written file by file checked for imports
 * that do not resolve; `typeCheck` relaxes both, and the declarations are written
 * either way. Each source is checked with the project that types it (see
 * {@link Tsconfig.projects}), and the entries are declared with their own. A package that imports its own name has the self-reference mapped to its sources.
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
   * @param written - Writes what else ships beside the bundled declarations (the types entry,
   * which runtime declarations can import), once they are written and before they are checked.
   * @returns Nothing once written.
   * @throws {Error} On a type error under `strict`, or a declaration warning not allowed.
   */
  public async emit(
    written: () => Promise<void> = async () => {},
  ): Promise<void> {
    const o = this.options;
    const sourceRoot = o.sourceRoot ?? SOURCE_ROOT;
    const selfReference = await new SelfReference(
      o.root,
      o.outDir,
      path.resolve(o.root, sourceRoot),
      o.entry,
    ).options();
    const compilerOptions = BundledDeclarations.merged(
      selfReference.compilerOptions,
      o.compilerOptions,
    );
    const typeCheck = o.typeCheck ?? NUXT_TYPE_CHECK;
    const report = new TypeCheckReport(typeCheck, o.warn);
    const ts = o.vue?.ts ?? (await new PackageResolver(o.root).typescript());
    const projects = new Tsconfig(o.tsconfig).projects(ts, [
      ...Object.values(o.entry),
      ...o.sources,
    ]);
    const [tsconfig = o.tsconfig] = projects.keys();
    const entryOutputs = new Map(
      Object.entries(o.entry).map(([name, file]) => [
        path.join(o.outDir, `${name}${o.exts[0] ?? ''}`),
        file,
      ]),
    );
    const sourceErrors =
      typeCheck === 'off'
        ? []
        : await [...projects].reduce<Promise<readonly string[]>>(
            async (previous, [project, files]) => [
              ...(await previous),
              ...(await new TypeChecker(
                o.root,
                project,
                compilerOptions,
                o.vue,
              ).sourceErrors(files, entryOutputs)),
            ],
            Promise.resolve([]),
          );
    if (sourceErrors.length > 0) {
      report.report(
        `declarations: ${sourceErrors.length} type error(s):\n${sourceErrors.join('\n')}`,
      );
    }
    const entries = await o.exts.reduce<Promise<readonly string[]>>(
      async (previous, extension) => {
        const sofar = await previous;
        const commonjs = extension === COMMONJS_EXTENSION;
        const bundle = await this.bundle(
          new Tsconfig(tsconfig).overridden(ts, compilerOptions),
          tsconfig,
          commonjs,
          commonjs ? (o.commonjsEntry ?? o.entry) : o.entry,
        );
        const files = await this.write(bundle, extension);
        await bundle.close();
        return [...sofar, ...files];
      },
      Promise.resolve([]),
    );
    await written();
    const outputs = await walk(o.outDir);
    const declarations = outputs
      .filter((file) => DECLARATION_RE.test(file))
      .map((file) => path.join(o.outDir, file));
    const errors =
      typeCheck === 'off'
        ? []
        : await new TypeChecker(
            o.root,
            tsconfig,
            compilerOptions,
            o.vue,
          ).declarationErrors(o.outDir, entries, declarations);
    if (errors.length > 0) {
      report.report(
        `declarations: the written declarations have ${errors.length} type error(s):\n${errors.join('\n')}`,
      );
    }
  }

  /**
   * The declaration bundle of the entries, configured as `tsdown` configures `rolldown-plugin-dts`.
   * The ES declarations come from a regular build of the sources, as in `tsdown`'s ES build, and
   * only they are written (see {@link write}): Rolldown orders an entry's imports by that build's
   * module graph, so a declarations-only build would order them differently. The CommonJS
   * declarations (`.d.cts`) are a declarations-only bundle of their own, as in `tsdown`'s: an entry whose only value export is its default declares it as `export =`, the
   * `module.exports` of its CommonJS build, with any type exports on a namespace merged with it
   * (see {@link CommonjsDefault}). An entry with other value exports keeps `export default`, as
   * its CommonJS build sets `exports.default`.
   *
   * @param compilerOptions - The compiler options the declarations are emitted under.
   * @param tsconfig - The tsconfig of the entries' project.
   * @param commonjs - Whether the bundle is the CommonJS declarations'.
   * @param entries - The entries the bundle declares.
   * @returns The bundle, not written yet.
   */
  private async bundle(
    compilerOptions: CompilerOverrides,
    tsconfig: string,
    commonjs: boolean,
    entries: Readonly<Record<string, string>>,
  ): Promise<RolldownBuild> {
    const o = this.options;
    return rolldown({
      input: { ...entries },
      cwd: o.root,
      ...(o.pinTsconfig ? { tsconfig: o.tsconfig } : {}),
      external: [...o.external],
      plugins: [
        ...(o.plugins ?? []),
        EntryExternals.declarationPlugin(entries),
        AssetDeclarations.plugin(),
        BuildPathGuard.plugin(() => o.root) as RolldownPlugin,
        new DeclarationFinisher().plugin(),
        ...(commonjs ? [CommonjsDefault.plugin()] : []),
        dts({
          ...(commonjs ? { dtsOnly: true } : {}),
          tsconfig,
          sourcemap: o.sourcemap ?? true,
          compilerOptions,
          ...(o.eager ? { eager: true } : {}),
          cjsDefault: commonjs,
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
   * The JavaScript the bundle builds beside the declarations is not written: Vite writes the
   * module's own.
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
    const { output } = await bundle.generate({
      dir: o.outDir,
      format: 'es',
      entryFileNames: `[name]${extension}`,
      chunkFileNames:
        o.chunkFileNames?.(extension) ?? `[name]-[hash]${extension}`,
      sourcemap: o.sourcemap ?? true,
      minifyInternalExports: false,
    });
    const declarations = output.filter((file) =>
      DECLARATION_OUTPUT_RE.test(file.fileName),
    );
    await Promise.all(
      declarations.map(async (file) => {
        const target = path.join(o.outDir, file.fileName);
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(
          target,
          file.type === 'chunk' ? file.code : file.source,
        );
      }),
    );
    return declarations.flatMap((file) =>
      file.type === 'chunk' && file.isEntry
        ? [path.join(o.outDir, file.fileName)]
        : [],
    );
  }
}
