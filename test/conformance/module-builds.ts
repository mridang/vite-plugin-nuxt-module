import { rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { copyDirectory } from '../utils/fs.js';
import type { Checkout } from './checkout.js';
import type { ConformanceModule } from './modules.js';
import type { CommandResult, Shell } from './shell.js';

/** How the plugin's build of a module went. */
export interface PluginBuild {
  /** Whether it built with the default `typeCheck: "strict"`. */
  readonly strict: boolean;
  /** Whether it built at all, relaxing the type check to `warn` when strict failed. */
  readonly built: boolean;
  /** The tail of the failed strict build's output, when it failed. */
  readonly strictError?: string;
}

/**
 * The two builds of a checked-out module: with its own `@nuxt/module-builder`, and with this plugin
 * from a `vite.config.ts`. Each output directory is snapshotted, since both builds write to the
 * same place.
 */
export class ModuleBuilds {
  /**
   * @param module - The module built.
   * @param checkout - Its repository, prepared.
   * @param shell - Runs the build commands.
   * @param snapshots - The directory the two output snapshots are copied into.
   */
  public constructor(
    private readonly module: ConformanceModule,
    private readonly checkout: Checkout,
    private readonly shell: Shell,
    private readonly snapshots: string,
  ) {}

  /**
   * Where the snapshot of the `@nuxt/module-builder` build is.
   *
   * @returns Its directory.
   */
  public get baselineOutput(): string {
    return path.join(this.snapshots, 'baseline');
  }

  /**
   * Where the snapshot of the plugin's build is.
   *
   * @returns Its directory.
   */
  public get pluginOutput(): string {
    return path.join(this.snapshots, 'plugin');
  }

  /**
   * The repository's output directory, where both builds write.
   *
   * @returns Its path.
   */
  private get output(): string {
    return path.join(this.checkout.directory, 'dist');
  }

  /**
   * Builds the module with its own build commands and snapshots the output.
   *
   * @returns Nothing once the snapshot is taken.
   * @throws {Error} When the module's own build fails.
   */
  public async baseline(): Promise<void> {
    await rm(this.output, { recursive: true, force: true });
    await this.sequence(this.module.baseline);
    await this.snapshot(this.baselineOutput);
  }

  /**
   * Installs the plugin (`tarball`) and Vite, builds with `typeCheck: "strict"`, and again with
   * `warn` when that fails, then snapshots the output of the build that succeeded.
   *
   * @param tarball - This package, packed.
   * @returns How the build went.
   * @throws {Error} When installing the plugin, or a step before or after the build, fails.
   */
  public async plugin(tarball: string): Promise<PluginBuild> {
    await this.checkout.addDevDependencies([
      'vite@^8',
      tarball,
      ...this.module.devDependencies,
    ]);
    await this.sequence(this.module.before);
    const strict = await this.vite('strict');
    const relaxed = strict.code === 0 ? strict : await this.vite('warn');
    const built = relaxed.code === 0;
    if (built) {
      await this.sequence(this.module.after);
      await this.snapshot(this.pluginOutput);
    }
    return {
      strict: strict.code === 0,
      built,
      ...(strict.code === 0 ? {} : { strictError: strict.output.slice(-3000) }),
    };
  }

  /**
   * Writes `vite.config.ts` with the module's options and `typeCheck`, and runs `vite build`.
   *
   * @param typeCheck - The type-check mode the build runs with.
   * @returns How `vite build` exited.
   */
  private async vite(typeCheck: 'strict' | 'warn'): Promise<CommandResult> {
    await rm(this.output, { recursive: true, force: true });
    await writeFile(
      path.join(this.checkout.directory, 'vite.config.ts'),
      [
        "import nuxtModule from '@mridang/vite-plugin-nuxt-module';",
        "import { defineConfig } from 'vite';",
        ...(this.module.vite?.imports ?? []),
        '',
        'export default defineConfig({',
        '  plugins: [',
        `    nuxtModule({ ...${this.module.options}, typeCheck: '${typeCheck}' }),`,
        ...(this.module.vite?.plugins ?? []).map((plugin) => `    ${plugin},`),
        '  ],',
        '});',
        '',
      ].join('\n'),
    );
    return this.shell.attempt(
      path.join(this.checkout.directory, 'node_modules/.bin/vite'),
      ['build'],
      this.checkout.directory,
    );
  }

  /**
   * Runs shell command lines in the repository, one after another.
   *
   * @param lines - The command lines.
   * @returns Nothing once all have succeeded.
   * @throws {Error} When one fails.
   */
  private async sequence(lines: readonly string[]): Promise<void> {
    await lines.reduce<Promise<unknown>>(
      async (previous, line) =>
        previous.then(async () =>
          this.shell.script(line, this.checkout.directory),
        ),
      Promise.resolve(),
    );
  }

  /**
   * Copies the repository's output to `into`, replacing what is there.
   *
   * @param into - The snapshot directory.
   * @returns Nothing once copied.
   */
  private async snapshot(into: string): Promise<void> {
    await rm(into, { recursive: true, force: true });
    await copyDirectory(this.output, into);
  }
}
