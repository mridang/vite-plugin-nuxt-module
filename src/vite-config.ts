import { COMMONJS_EXTENSION, NODE_TARGET, OUT_DIR } from './defaults.js';
import { exists } from './exists.js';
import { Tsconfig } from './tsconfig.js';
import { WarningPolicy } from './warning-policy.js';
import type { BuildOutcome } from './build-outcome.js';
import type { ChunkNames } from './chunk-names.js';
import type { ResolvedOptions } from './resolved-options.js';
import type { OutputOptions } from 'rolldown';
import type { UserConfig } from 'vite';

/**
 * The Vite config a module is built with: ESM entries for Node, every declared dependency, the
 * Nuxt packages and the Node built-ins external, warnings as errors. A setting the project's own
 * Vite config makes (`build.outDir`, ...) is left to it.
 */
export class ViteConfig {
  /**
   * @param options - The resolved options.
   * @param user - The project's Vite config.
   */
  public constructor(
    private readonly options: ResolvedOptions,
    private readonly user: UserConfig,
  ) {}

  /**
   * The config the plugin adds.
   *
   * @param customLogger - The logger that records Vite's warnings.
   * @param outcome - Where a failed build is recorded.
   * @returns The config.
   */
  public async build(
    customLogger: NonNullable<UserConfig['customLogger']>,
    outcome: BuildOutcome,
  ): Promise<UserConfig> {
    const { options: o, user } = this;
    const commonjs = o.commonjsEntries.length > 0;
    const policy = new WarningPolicy(o.allowWarnings, outcome);
    const tsconfig = await Tsconfig.locate(o.root, o.tsconfig);
    return {
      ...(tsconfig && (await exists(tsconfig)) ? { tsconfig } : {}),
      ...(user.customLogger ? {} : { customLogger }),
      ...(user.publicDir === undefined ? { publicDir: false } : {}),
      ssr: { noExternal: true },
      build: {
        ssr: true,
        target: user.build?.target ?? o.target ?? NODE_TARGET,
        sourcemap: o.sourcemap,
        outDir: user.build?.outDir ?? OUT_DIR,
        emptyOutDir: user.build?.emptyOutDir ?? true,
        minify: user.build?.minify ?? false,
        lib: {
          entry: { ...o.entry },
          ...(commonjs ? {} : { formats: ['es' as const] }),
        },
        rolldownOptions: {
          external: [...o.external],
          preserveEntrySignatures: 'strict',
          cwd: o.root,
          output: commonjs
            ? [
                ViteConfig.output('es', o.extension, 'named', o.chunks),
                ViteConfig.output('cjs', COMMONJS_EXTENSION, 'auto', o.chunks),
              ]
            : ViteConfig.output('es', o.extension, 'named', o.chunks),
          onLog: policy.onLog,
          onwarn: policy.onwarn,
        },
      },
    };
  }

  /**
   * One output of the bundle: entries named `<name><extension>`, chunks as unbuild names them. A
   * Vite SSR build names entries `[name].js` whatever `lib.fileName` says, so the names are set
   * here. The CommonJS output exports a module with only a default export as `module.exports`,
   * as `@nuxt/module-builder`'s does. Like the output of its version 2 (tsdown), the bundle keeps
   * legal comments, pure annotations and JSDoc, that of inlined code included. A JSDoc `@typedef`
   * of inlined code declares no type a consumer sees: TypeScript reads the entry's declaration,
   * which is written from the sources, not the JavaScript entry beside it.
   *
   * @param format - The output format.
   * @param extension - The extension of its files.
   * @param exportMode - How its entries export.
   * @param chunks - How its chunks are named.
   * @returns The output options.
   */
  private static output(
    format: 'es' | 'cjs',
    extension: string,
    exportMode: 'named' | 'auto',
    chunks: ChunkNames,
  ): OutputOptions {
    return {
      format,
      entryFileNames: (chunk: { name: string }) => `${chunk.name}${extension}`,
      exports: exportMode,
      topLevelVar: false,
      comments: { legal: true, annotation: true, jsdoc: true },
      chunkFileNames: chunks.fileNames(extension),
    };
  }
}
