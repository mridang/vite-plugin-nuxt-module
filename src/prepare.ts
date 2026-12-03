import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { text } from 'node:stream/consumers';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { firstFound } from './exists.js';
import { ModuleStub } from './module-stub.js';
import { PackageResolver } from './resolve.js';

/** The Nuxt packages `nuxi` comes with, in the order they are looked for. */
const NUXT_PACKAGES: readonly string[] = [
  'nuxt-nightly',
  'nuxt',
  'nuxt3',
  'nuxt-edge',
];

/** The Nuxt config `nuxt-module-build prepare` prepares a module with (the module itself is added on top). */
export const PREPARE_OVERRIDES = {
  compatibilityDate: '2024-04-03',
  typescript: { builder: 'shared' },
  imports: { autoImport: false },
} as const;

/**
 * Runs in a child process: `nuxi prepare` through `@nuxt/cli`'s `runCommand`, with what
 * `nuxt-module-build prepare` hands it: its overrides, the module, and a hook that writes every app
 * template, so the module's playground types (`.nuxt/tsconfig.json`, `#app`, `#imports`,
 * `#build/*`) exist before the module is built. The hook is a function: it is written here, not
 * passed in.
 */
const PREPARE_SCRIPT = `
const o = JSON.parse(process.env.NUXT_MODULE_PREPARE);
const { runCommand } = await import(o.cli);
await runCommand("prepare", [o.root], {
  overrides: {
    ...o.overrides,
    modules: [
      ...(o.module ? [o.module] : []),
      (_options, nuxt) => {
        nuxt.hooks.hook("app:templates", (app) => {
          for (const template of app.templates) template.write = true;
        });
      },
    ],
  },
});
process.exit(0);
`;

/**
 * `nuxt-module-build prepare` for a module: `nuxi prepare` in its directory with the module
 * installed, which writes its types into the build directory (`.nuxt`) the module's tsconfig
 * extends. Each other Nuxt root the tsconfig extends (`nuxtRoots`) is prepared first, without the
 * module, since its own config installs what it needs. It runs in a child process so Nuxt's globals
 * and open handles never reach the build.
 */
export class ModulePreparation {
  /**
   * @param root - The module's directory.
   * @param moduleEntry - The module's source file, relative to `root`.
   * @param output - Where the built module is written (absolute): a stub stands in for it while
   *   the prepare runs, when no build is there yet (see {@link ModuleStub}).
   * @param nuxtRoots - The other directories (absolute) whose `.nuxt` the tsconfig extends, each
   *   prepared before the module's own root.
   */
  public constructor(
    private readonly root: string,
    private readonly moduleEntry: string,
    private readonly output?: string,
    private readonly nuxtRoots: readonly string[] = [],
  ) {}

  /**
   * Prepares the module.
   *
   * @returns Nothing once `nuxi prepare` succeeded.
   * @throws {Error} When Nuxt is not installed or the prepare fails, with its output.
   */
  public async run(): Promise<void> {
    const stub = this.output
      ? new ModuleStub(
          this.root,
          path.resolve(this.root, this.moduleEntry),
          this.output,
        )
      : undefined;
    const stubbed = (await stub?.write()) ?? false;
    try {
      await this.prepare();
    } finally {
      if (stubbed) {
        await stub?.remove();
      }
    }
  }

  /**
   * Runs `nuxi prepare` for each of {@link nuxtRoots}, then for the module's own root.
   *
   * @returns Nothing once every prepare succeeded.
   * @throws {Error} When Nuxt is not installed or a prepare fails, with its output.
   */
  private async prepare(): Promise<void> {
    const cli = await this.cli();
    if (!cli) {
      throw new Error(
        `nuxtModule: prepare needs \`nuxt\` (or \`@nuxt/cli\`) installed in ${this.root}`,
      );
    }
    await this.nuxtRoots.reduce<Promise<void>>(async (previous, directory) => {
      await previous;
      return this.nuxi(cli, directory, undefined);
    }, Promise.resolve());
    await this.nuxi(cli, this.root, path.resolve(this.root, this.moduleEntry));
  }

  /**
   * Runs `nuxi prepare` for `directory` in a child process.
   *
   * @param cli - The `@nuxt/cli` entry to run.
   * @param directory - The Nuxt root to prepare (absolute).
   * @param module - The module to install in it, when it is the module's own root.
   * @returns Nothing once it succeeded.
   * @throws {Error} When the prepare fails, with its output.
   */
  private async nuxi(
    cli: string,
    directory: string,
    module: string | undefined,
  ): Promise<void> {
    const options = {
      cli: pathToFileURL(cli).href,
      root: directory,
      module,
      overrides: PREPARE_OVERRIDES,
    };
    const child = spawn(
      process.execPath,
      ['--input-type=module', '-e', PREPARE_SCRIPT],
      {
        cwd: directory,
        env: { ...process.env, NUXT_MODULE_PREPARE: JSON.stringify(options) },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    const closed = once(child, 'close');
    const [stdout, stderr] = await Promise.all([
      text(child.stdout),
      text(child.stderr),
    ]);
    const closedWith: readonly unknown[] = await closed;
    const exit = closedWith.at(0);
    const code = typeof exit === 'number' ? exit : 1;
    const output = `${stdout}${stderr}`;
    if (code !== 0) {
      throw new Error(`nuxtModule: preparing ${directory} failed\n${output}`);
    }
  }

  /**
   * `@nuxt/cli` (`nuxi`): the copy the installed Nuxt comes with, else the module's own.
   *
   * @returns Its entry, when it is installed.
   */
  private async cli(): Promise<string | undefined> {
    const resolver = new PackageResolver(this.root);
    const viaNuxt = await firstFound(NUXT_PACKAGES, async (name) => {
      const nuxt = await resolver.realDirectory(name);
      return nuxt ? new PackageResolver(nuxt).find('@nuxt/cli') : undefined;
    });
    return viaNuxt ?? resolver.find('@nuxt/cli');
  }
}
