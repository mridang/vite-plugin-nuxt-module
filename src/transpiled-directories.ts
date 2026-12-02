import path from 'node:path';

import { RUNTIME_OUT_DIR } from './defaults.js';
import { exists } from './exists.js';
import { posixPath } from './posix-path.js';

/** An extra source directory built file by file, and the output directory it is written to under `outDir`. */
export interface TranspiledDirectory {
  /** Its absolute path. */
  readonly directory: string;
  /** Its output directory under `outDir`: its path relative to the source root (`features`). */
  readonly out: string;
}

/** Resolves the `transpileDirs` option, failing on a directory the build could not write back to its place. */
export class TranspiledDirectories {
  /**
   * The directories of the option, each resolved against the project root.
   *
   * @param root - The project root.
   * @param sourceRoot - The absolute source root the directories must lie inside.
   * @param runtimeDir - The absolute runtime directory, if the module has one.
   * @param directories - The directories as given.
   * @returns Each directory with its output directory.
   * @throws {Error} When a directory is missing, lies outside the source root, or overlaps the runtime.
   */
  public static async resolve(
    root: string,
    sourceRoot: string,
    runtimeDir: string | undefined,
    directories: readonly string[],
  ): Promise<readonly TranspiledDirectory[]> {
    return Promise.all(
      directories.map(async (given) => {
        const directory = path.resolve(root, given);
        if (!(await exists(directory))) {
          throw new Error(`nuxtModule: transpileDirs ${given} not found`);
        }
        const out = posixPath(path.relative(sourceRoot, directory));
        if (out === '' || out.startsWith('..') || path.isAbsolute(out)) {
          throw new Error(
            `nuxtModule: transpileDirs ${given} must lie inside the source root`,
          );
        }
        const overlapsRuntime =
          runtimeDir !== undefined &&
          (directory === runtimeDir ||
            directory.startsWith(`${runtimeDir}${path.sep}`) ||
            runtimeDir.startsWith(`${directory}${path.sep}`));
        if (overlapsRuntime || out === RUNTIME_OUT_DIR) {
          throw new Error(
            `nuxtModule: transpileDirs ${given} overlaps the runtime directory, which is built file by file already`,
          );
        }
        return { directory, out };
      }),
    );
  }
}
