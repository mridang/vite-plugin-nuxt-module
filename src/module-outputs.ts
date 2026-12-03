import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createLogger } from 'vite';

import { AfterBuildStep } from './after-build.js';
import { BundledDeclarations } from './declarations/bundle.js';
import { VueTools } from './declarations/vue.js';
import {
  COMMONJS_EXTENSION,
  PLUGIN_PREFIX,
  RUNTIME_OUT_DIR,
  TYPES_ENTRY,
} from './defaults.js';
import { exists } from './exists.js';
import { HoistedTypes } from './hoisted-types.js';
import { ModuleJson } from './module-json.js';
import { TsconfigChain } from './nuxt-tsconfig.js';
import { RuntimeBuild } from './runtime-build.js';
import { RuntimeDirectory } from './runtime-directory.js';
import { RuntimeExternals } from './runtime-externals.js';
import { TypesEntry } from './types-entry.js';
import type { TypeCheckWarn } from './declarations/type-check-report.js';
import type { ResolvedOptions } from './resolved-options.js';
import type { TranspiledDirectory } from './transpiled-directories.js';
import type { Plugin, ResolvedConfig } from 'vite';

/** A runtime file the source check starts from: a script, a declaration or a component. */
const SHIPPED_SOURCE_PATTERN = /\.(?:[cm]?[jt]sx?|vue)$/u;

/**
 * The steps that run once the module bundle is written, each skipped after a failed build: the
 * per-file runtime and its declarations, then the bundled entries' declarations, `module.json` and
 * `types.d.mts`. They run in plugin order.
 */
export class ModuleOutputs {
  /**
   * @param options - Reads the build's options, once Vite has resolved its config.
   */
  public constructor(private readonly options: () => ResolvedOptions) {}

  /**
   * `<name>.d.ts` copies of each `<name>.d.mts` (the bundled entries' and the types entry's), for
   * consumers on `node10` resolution.
   *
   * @param outDir - The output directory.
   * @param names - The output names of the declarations.
   * @returns Nothing once written.
   */
  public static async writeCompatibleDeclarations(
    outDir: string,
    names: readonly string[],
  ): Promise<void> {
    await Promise.all(
      names.map(async (name) => {
        const mts = path.join(outDir, `${name}.d.mts`);
        if (await exists(mts)) {
          await writeFile(
            path.join(outDir, `${name}.d.ts`),
            await readFile(mts),
          );
        }
      }),
    );
  }

  /**
   * Where `typeCheck: "warn"` reports type errors: a logger of its own at the build's log level.
   * The build's logger fails the build on every warning it records, which `warn` is there to avoid.
   *
   * @param config - The resolved config.
   * @returns The reporter.
   */
  private static typeCheckWarn(
    config: Pick<ResolvedConfig, 'logLevel'>,
  ): TypeCheckWarn {
    const logger = createLogger(config.logLevel);
    return (message) => {
      logger.warn(`[${PLUGIN_PREFIX}] ${message}`);
    };
  }

  /**
   * The step that writes the per-file runtime and each `transpileDirs` directory, with their
   * declarations, one tree after another.
   *
   * @returns The plugin.
   */
  public runtimePlugin(): Plugin {
    return new AfterBuildStep(`${PLUGIN_PREFIX}:runtime`, async (config) => {
      const o = this.options();
      const trees: readonly TranspiledDirectory[] = [
        ...(o.runtimeDir
          ? [{ directory: o.runtimeDir, out: RUNTIME_OUT_DIR }]
          : []),
        ...o.transpiledDirectories,
      ];
      await trees.reduce<Promise<void>>(async (previous, tree) => {
        await previous;
        await new RuntimeBuild({
          root: o.root,
          entry: o.entry,
          runtimeDir: tree.directory,
          outSubdir: tree.out,
          siblings: trees.filter((other) => other.directory !== tree.directory),
          exclude: o.runtimeExclude,
          extension: o.extension,
          dts: o.dts,
          tsconfig: o.tsconfig,
          outDir: path.resolve(config.root, config.build.outDir),
          typeCheck: o.typeCheck,
          warn: ModuleOutputs.typeCheckWarn(config),
          sourceRoot: path.resolve(o.root, o.sourceRoot),
        }).write();
      }, Promise.resolve());
    }).plugin();
  }

  /**
   * The step that writes the bundled declarations, `module.json` and the types entry.
   *
   * @returns The plugin.
   */
  public outputsPlugin(): Plugin {
    return new AfterBuildStep(`${PLUGIN_PREFIX}:outputs`, async (config) => {
      const o = this.options();
      const outDir = path.resolve(config.root, config.build.outDir);
      if (o.dts) {
        const tsconfig = await new TsconfigChain(
          o.root,
          o.tsconfig,
        ).effective();
        const runtime = o.runtimeDir
          ? await new RuntimeDirectory(o.runtimeDir).files(o.runtimeExclude)
          : [];
        const shipped = runtime.map((file) =>
          path.join(o.runtimeDir ?? '', file),
        );
        const shipsVue = shipped.some((file) => file.endsWith('.vue'));
        await new BundledDeclarations({
          root: o.root,
          entry: o.entry,
          sources: [
            ...Object.values(o.entry),
            ...shipped.filter((file) => SHIPPED_SOURCE_PATTERN.test(file)),
          ],
          ...(shipsVue ? { vue: await VueTools.load(o.root) } : {}),
          tsconfig,
          external: o.external,
          exts:
            o.commonjsEntries.length > 0
              ? [o.extension, COMMONJS_EXTENSION]
              : [o.extension],
          commonjsEntry: Object.fromEntries(
            Object.entries(o.entry).filter(([name]) =>
              o.commonjsEntries.includes(name),
            ),
          ),
          outDir,
          pinTsconfig: true,
          eager: o.eager,
          allowWarnings: o.allowWarnings,
          sourcemap: o.sourcemap,
          sourceRoot: o.sourceRoot,
          typeCheck: o.typeCheck,
          warn: ModuleOutputs.typeCheckWarn(config),
          compilerOptions: await new HoistedTypes(o.root).compilerOptions(
            tsconfig,
          ),
          chunkFileNames: (extension) => o.chunks.fileNames(extension),
          plugins: o.runtimeDir
            ? [RuntimeExternals.declarationPlugin(o.runtimeDir)]
            : [],
        }).emit(async () => {
          await TypesEntry.write(outDir, o.extension);
          if (o.compatible && o.extension === '.mjs') {
            await ModuleOutputs.writeCompatibleDeclarations(outDir, [
              ...Object.keys(o.entry),
              TYPES_ENTRY,
            ]);
          }
        });
      }
      await new ModuleJson({ ...o, outDir }).write();
    }).plugin();
  }
}
