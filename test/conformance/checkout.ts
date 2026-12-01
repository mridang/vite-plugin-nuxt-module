import path from 'node:path';

import { pathExists } from '../utils/fs.js';

import type { ConformanceModule } from './modules.js';
import type { Shell } from './shell.js';

/**
 * A module's repository on disk at its release tag, with its own dependencies installed by its own
 * package manager (pnpm, or yarn where it has a `yarn.lock`), run directly, so pnpm switches to the version the repository pins.
 */
export class Checkout {
  /**
   * @param module - The module checked out.
   * @param directory - Where the repository is cloned.
   * @param shell - Runs the git and package-manager commands.
   */
  public constructor(
    private readonly module: ConformanceModule,
    public readonly directory: string,
    private readonly shell: Shell,
  ) {}

  /**
   * Clones the repository at its tag, or resets an earlier clone to it (keeping its `node_modules`
   * so the install is quick), then installs its locked dependencies.
   *
   * @returns Nothing once the repository is clean and installed.
   * @throws {Error} When the clone or the install fails.
   */
  public async prepare(): Promise<void> {
    const parent = path.dirname(this.directory);
    if (await this.has('.git')) {
      await this.shell.run(
        'git',
        ['reset', '--hard', '-q', 'HEAD'],
        this.directory,
      );
      await this.shell.run(
        'git',
        ['clean', '-fdxq', '-e', 'node_modules'],
        this.directory,
      );
    } else {
      await this.shell.run(
        'git',
        [
          'clone',
          '-q',
          '--depth',
          '1',
          '--branch',
          this.module.tag,
          `https://github.com/${this.module.repository}.git`,
          this.directory,
        ],
        parent,
      );
    }
    await this.shell.run(
      await this.manager(),
      ['install', '--frozen-lockfile'],
      this.directory,
    );
  }

  /**
   * Adds development dependencies to the repository's root package.
   *
   * @param specifiers - `name@range` specifiers, or absolute tarball paths.
   * @returns Nothing once they are installed.
   * @throws {Error} When the package manager fails.
   */
  public async addDevDependencies(
    specifiers: readonly string[],
  ): Promise<void> {
    const manager = await this.manager();
    const workspaceRoot =
      manager === 'yarn' || (await this.has('pnpm-workspace.yaml'))
        ? ['-w']
        : [];
    const flags = manager === 'yarn' ? ['-D', '-W'] : ['-D', ...workspaceRoot];
    await this.shell.run(
      manager,
      ['add', ...flags, ...specifiers],
      this.directory,
    );
  }

  /**
   * The package manager the repository is locked with.
   *
   * @returns `yarn` for a repository with a `yarn.lock`, else `pnpm`.
   */
  public async manager(): Promise<'pnpm' | 'yarn'> {
    return (await this.has('yarn.lock')) ? 'yarn' : 'pnpm';
  }

  /**
   * Whether the repository has `name` at its root.
   *
   * @param name - A file or directory name.
   * @returns Whether it exists.
   */
  private async has(name: string): Promise<boolean> {
    return pathExists(path.join(this.directory, name));
  }
}
