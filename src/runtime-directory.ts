import path from 'node:path';

import { NUXT_RUNTIME_DIR, TEST_FILE_GLOBS } from './defaults.js';
import { exists } from './exists.js';
import { matchesAnyGlob } from './glob.js';
import { walk } from './walk.js';

/** Runtime files never shipped: tests and stories (globs relative to the runtime directory). */
const RUNTIME_EXCLUDE: readonly string[] = [
  ...TEST_FILE_GLOBS,
  '**/*.stories.*',
];

/** The module's runtime directory, built file by file because the consuming Nuxt app compiles it. */
export class RuntimeDirectory {
  /**
   * @param directory - Its absolute path.
   */
  public constructor(public readonly directory: string) {}

  /**
   * The module's runtime directory: the one given, which must exist, else `src/runtime` when the
   * module has one.
   *
   * @param root - The module's directory.
   * @param option - The `runtimeDir` option.
   * @returns Its absolute path, or `undefined` for `runtimeDir: false` or a module without one.
   * @throws {Error} When a directory given does not exist.
   */
  public static async locate(
    root: string,
    option: string | false | undefined,
  ): Promise<string | undefined> {
    if (option === false) {
      return undefined;
    }
    const directory = path.resolve(root, option ?? NUXT_RUNTIME_DIR);
    if (await exists(directory)) {
      return directory;
    }
    if (option !== undefined) {
      throw new Error(`nuxtModule: runtime directory ${option} not found`);
    }
    return undefined;
  }

  /**
   * The runtime files that ship, relative to the directory: all but tests, stories and `exclude`.
   *
   * @param exclude - Further globs, relative to the directory.
   * @returns The files, with forward slashes, sorted.
   */
  public async files(exclude: readonly string[]): Promise<readonly string[]> {
    const skipped = [...RUNTIME_EXCLUDE, ...exclude];
    const files = await walk(this.directory);
    return files.filter((file) => !matchesAnyGlob(file, skipped));
  }

  /**
   * Whether `file` lies inside the directory.
   *
   * @param file - An absolute file.
   * @returns Whether it does.
   */
  public contains(file: string): boolean {
    return file.startsWith(this.directory + path.sep);
  }
}
