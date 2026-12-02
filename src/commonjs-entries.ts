import path from 'node:path';

import { COMMONJS_EXTENSION } from './defaults.js';
import { ExportsMap } from './exports-map.js';
import { posixPath } from './posix-path.js';

/**
 * The bundled entries a package writes as CommonJS: those its `exports` map gives a `require`
 * target at `<outDir>/<name>.cjs`. `@nuxt/module-builder` writes no other CommonJS file for them.
 */
export class CommonjsEntries {
  /**
   * @param exportsField - The package's `exports` field, as written.
   * @param outDir - The output directory, relative to the package (posix separators).
   */
  public constructor(
    private readonly exportsField: unknown,
    private readonly outDir: string,
  ) {}

  /**
   * The entries, among `names`, that the exports map requires.
   *
   * @param names - The bundled entries' output names.
   * @returns The names of those with a `require` target, in the order given.
   */
  public of(names: readonly string[]): readonly string[] {
    const required = new Set(new ExportsMap(this.exportsField).requireFiles());
    return names.filter((name) =>
      required.has(
        posixPath(path.posix.join(this.outDir, `${name}${COMMONJS_EXTENSION}`)),
      ),
    );
  }
}
