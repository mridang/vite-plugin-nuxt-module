import { searchForWorkspaceRoot } from 'vite';

import { PLUGIN_PREFIX } from './defaults.js';
import { posixPath } from './posix-path.js';
import type { Plugin } from 'vite';

/** A written file: its name and its text. */
export type WrittenFile = readonly [string, string];

/**
 * Published output must not depend on, or reveal, where it was built: a file that names the build
 * machine's workspace (a virtual module's id in a region comment, a `__dirname` frozen at build
 * time) fails the build.
 */
export class BuildPathGuard {
  /**
   * @param workspaceRoot - The build machine's workspace root, with forward slashes.
   */
  public constructor(private readonly workspaceRoot: string) {}

  /**
   * The Vite plugin that checks every emitted file of the bundle.
   *
   * @param root - Reads the project root, once Vite has resolved its config.
   * @returns The plugin.
   */
  public static plugin(root: () => string): Plugin {
    return {
      name: `${PLUGIN_PREFIX}:no-build-paths`,
      apply: 'build',
      generateBundle(_options, bundle) {
        new BuildPathGuard(posixPath(searchForWorkspaceRoot(root()))).assert(
          Object.values(bundle).map((file): WrittenFile => {
            if (file.type === 'chunk') {
              return [file.fileName, file.code];
            }
            const text = typeof file.source === 'string' ? file.source : '';
            return [file.fileName, text];
          }),
        );
      },
    };
  }

  /**
   * The files among `files` whose text names the workspace root.
   *
   * @param files - Written files.
   * @returns Their names.
   */
  public leaking(files: Iterable<WrittenFile>): readonly string[] {
    return Iterator.from(files)
      .filter(([, text]) => text.includes(this.workspaceRoot))
      .map(([name]) => name)
      .toArray();
  }

  /**
   * Fails when any of `files` names the workspace root.
   *
   * @param files - Written files.
   * @returns Nothing when none does.
   * @throws {Error} Naming the files that do.
   */
  public assert(files: Iterable<WrittenFile>): void {
    const leaking = this.leaking(files);
    if (leaking.length > 0) {
      throw new Error(
        `build output names the build machine's path ${this.workspaceRoot}: ${leaking.join(', ')}`,
      );
    }
  }
}
