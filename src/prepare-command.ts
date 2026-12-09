import path from 'node:path';

import { loadConfigFromFile } from 'vite';

import { prepareModule } from './plugin.js';
import type { Plugin, PluginOption, UserConfig } from 'vite';

/** What the command prints when it is asked for help. */
export const USAGE = `Usage: nuxt-module-prepare [root] [--config <file>]

Prepares the Nuxt module in root (default: the current directory) as \`prepare: true\` does
before \`vite build\`: it writes .nuxt and builds nothing. The options are those of the
nuxtModule() plugin in the project's Vite config.`;

/**
 * The prepare of a module without its build: reads the project's Vite config, finds its
 * `nuxtModule()` plugin and runs what `prepare: true` runs first, with the options it resolves
 * (root, tsconfig, layout of version 1 or 2). It does not matter whether the plugin sets
 * `prepare`.
 */
export class PrepareCommand {
  /**
   * @param root - The project root, as `vite build <root>` takes it (default: the Vite config's
   *   `root`, else the current directory).
   * @param configFile - The Vite config file, relative to the current directory (default: the one
   *   Vite finds in the root).
   */
  public constructor(
    private readonly root?: string,
    private readonly configFile?: string,
  ) {}

  /**
   * The command a command line asks for.
   *
   * @param argv - The arguments after the command's name.
   * @returns The command, or the text to print when help is asked for.
   * @throws {Error} When an argument is not one the command takes.
   */
  public static parse(argv: readonly string[]): PrepareCommand | string {
    return PrepareCommand.read(argv, undefined, undefined);
  }

  /**
   * Reads the arguments one at a time.
   *
   * @param argv - The arguments left.
   * @param root - The root read so far.
   * @param configFile - The config file read so far.
   * @returns The command, or the text to print when help is asked for.
   * @throws {Error} When an argument is not one the command takes.
   */
  private static read(
    argv: readonly string[],
    root: string | undefined,
    configFile: string | undefined,
  ): PrepareCommand | string {
    const [argument = '', ...rest] = argv;
    if (argv.length === 0) {
      return new PrepareCommand(root, configFile);
    }
    if (argument === '--help' || argument === '-h') {
      return USAGE;
    }
    if (argument === '--config' || argument === '-c') {
      const [file, ...after] = rest;
      if (!file) {
        throw new Error(`nuxt-module-prepare: ${argument} needs a file`);
      }
      return PrepareCommand.read(after, root, file);
    }
    if (argument.startsWith('-') || root !== undefined) {
      throw new Error(`nuxt-module-prepare: unexpected argument ${argument}`);
    }
    return PrepareCommand.read(rest, argument, configFile);
  }

  /**
   * Prepares the module.
   *
   * @returns Nothing once `.nuxt` is written.
   * @throws {Error} When there is no Vite config or no `nuxtModule()` plugin in it, or the
   *   prepare fails.
   */
  public async run(): Promise<void> {
    const start = path.resolve(this.root ?? process.cwd());
    const loaded = await loadConfigFromFile(
      { command: 'build', mode: 'production' },
      this.configFile && path.resolve(this.configFile),
      start,
    );
    if (!loaded) {
      throw new Error(`nuxt-module-prepare: no Vite config found in ${start}`);
    }
    const root = this.root
      ? start
      : path.resolve(loaded.config.root ?? process.cwd());
    await prepareModule(await PrepareCommand.flatten(loaded.config.plugins), {
      ...loaded.config,
      root,
    } satisfies UserConfig);
  }

  /**
   * The plugins of a Vite config's `plugins`, which nest lists and promises.
   *
   * @param option - The `plugins` option.
   * @returns The plugins.
   */
  private static async flatten(
    option: PluginOption | undefined,
  ): Promise<Plugin[]> {
    const resolved = await option;
    if (Array.isArray(resolved)) {
      const nested = await Promise.all(
        resolved.map(async (item: PluginOption) =>
          PrepareCommand.flatten(item),
        ),
      );
      return nested.flat();
    }
    return resolved ? [resolved] : [];
  }
}
