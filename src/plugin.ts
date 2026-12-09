import path from 'node:path';

import { BuildOutcome } from './build-outcome.js';
import { CommonjsPrune } from './commonjs-prune.js';
import { OUT_DIR, PLUGIN_PREFIX } from './defaults.js';
import { EntryExternals } from './entry-externals.js';
import { ImplicitDependencies } from './implicit-dependencies.js';
import { LoggedWarnings } from './logged-warnings.js';
import { ModuleOutputs } from './module-outputs.js';
import { BuildPathGuard } from './no-build-paths.js';
import { TsconfigChain } from './nuxt-tsconfig.js';
import { ModulePreparation } from './prepare.js';
import { OptionsResolver } from './resolved-options.js';
import { RuntimeExternals } from './runtime-externals.js';
import { ViteConfig } from './vite-config.js';
import type { NuxtModuleOptions } from './options.js';
import type { ResolvedOptions } from './resolved-options.js';
import type { Plugin } from 'vite';

/**
 * One Vite build of a Nuxt module: the options it resolves once Vite reads the project's config,
 * and the plugins that share them.
 */
class NuxtModuleBuild {
  /** The resolved options, once the config hook has run. */
  #resolved: ResolvedOptions | undefined;

  /** The build's outcome, shared by the steps that run after the bundle. */
  readonly #outcome = new BuildOutcome();

  /**
   * @param options - The options given to `nuxtModule()`.
   */
  public constructor(private readonly options: NuxtModuleOptions) {}

  /**
   * The resolved options.
   *
   * @returns The options.
   * @throws {Error} When read before Vite resolved its config.
   */
  public current(): ResolvedOptions {
    if (!this.#resolved) {
      throw new Error('nuxtModule: used before Vite resolved its config');
    }
    return this.#resolved;
  }

  /**
   * The plugins of the build, in the order they run.
   *
   * @returns The plugins.
   */
  public plugins(): Plugin[] {
    const logged = new LoggedWarnings(this.#outcome);
    const current = (): ResolvedOptions => this.current();
    const outputs = new ModuleOutputs(current);
    return [
      logged.plugin(),
      this.configPlugin(logged),
      RuntimeExternals.vitePlugin(() => this.current().runtimeDir),
      EntryExternals.vitePlugin(() => this.current().entry),
      new ImplicitDependencies(current).plugin(),
      new CommonjsPrune(() => this.current().commonjsEntries).plugin(),
      BuildPathGuard.plugin(() => this.current().root),
      outputs.runtimePlugin(),
      outputs.outputsPlugin(),
    ];
  }

  /**
   * The plugin that resolves the options, prepares the module when asked, checks the tsconfig
   * chain and adds the build's Vite config.
   *
   * @param logged - Records Vite's warnings.
   * @returns The plugin.
   */
  private configPlugin(logged: LoggedWarnings): Plugin {
    return {
      name: `${PLUGIN_PREFIX}:config`,
      apply: 'build',
      enforce: 'pre',
      config: async (user) => {
        const root = path.resolve(user.root ?? process.cwd());
        const o = await new OptionsResolver(this.options, root, user).resolve();
        this.#resolved = o;
        const chain = new TsconfigChain(root, o.tsconfig);
        if (o.prepare) {
          const moduleEntry = new Map(Object.entries(o.entry)).get('module');
          const outDir = path.resolve(root, user.build?.outDir ?? OUT_DIR);
          await new ModulePreparation(
            root,
            moduleEntry ?? '',
            path.join(outDir, `module${o.extension}`),
            await chain.pendingNuxtRoots(),
            {
              entries: o.entry,
              outDir,
              runtimeDir: o.runtimeDir,
              transpiledDirectories: o.transpiledDirectories.map(
                ({ directory }) => directory,
              ),
            },
          ).run();
        }
        await chain.optional(o.dts || o.prepare);
        return new ViteConfig(o, user).build(logged.logger, this.#outcome);
      },
    };
  }
}

/**
 * The Vite build of a Nuxt module, as a set of plugins that read the project's own Vite config
 * (`root`, `build.outDir`, ...) and add what `@nuxt/module-builder` does: the module and any extra
 * `entry` bundled with bundled declarations, the runtime directory transpiled file by file, and
 * `module.json` and `types.d.mts` written last. The plugins apply to `vite build` only.
 *
 * ```ts
 * export default defineConfig({
 *   plugins: [nuxtModule({ entry: { server: "src/server.ts" } })],
 * });
 * ```
 *
 * @param options - The build's options.
 * @returns The plugins.
 */
export function nuxtModule(options: NuxtModuleOptions = {}): Plugin[] {
  return new NuxtModuleBuild(options).plugins();
}
