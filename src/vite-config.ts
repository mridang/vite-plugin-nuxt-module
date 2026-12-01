import { NODE_TARGET, OUT_DIR } from './defaults.js';
import { exists } from './exists.js';
import { ModuleOutputs } from './module-outputs.js';
import { Tsconfig } from './tsconfig.js';
import { WarningPolicy } from './warning-policy.js';
import type { BuildOutcome } from './build-outcome.js';
import type { ResolvedOptions } from './resolved-options.js';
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
        lib: { entry: { ...o.entry }, formats: ['es'] },
        rolldownOptions: {
          external: [...o.external],
          preserveEntrySignatures: 'strict',
          cwd: o.root,
          output: {
            entryFileNames: (chunk: { name: string }) =>
              `${chunk.name}${o.extension}`,
            exports: 'named',
            topLevelVar: false,
            chunkFileNames: ModuleOutputs.sharedChunkFileNames(o.extension),
          },
          onLog: policy.onLog,
          onwarn: policy.onwarn,
        },
      },
    };
  }
}
