import path from 'node:path';

import { COMMONJS_EXTENSION } from './defaults.js';
import { ExportsMap } from './exports-map.js';
import { posixPath } from './posix-path.js';

/**
 * The bundled entries a package writes as CommonJS. When its `exports` map gives some entries a
 * `require` target at `<outDir>/<name>.cjs`, those are the only ones written. When it gives none,
 * every entry is written, as `@nuxt/module-builder` writes them with `rollup.emitCJS` (a package
 * whose build sets it, such as turnstile, names no `require` target).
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
   * The entries, among `names`, written as CommonJS.
   *
   * @param names - The bundled entries' output names.
   * @returns The names of those with a `require` target, or all of them when the exports map names
   * no `require` target at all, in the order given.
   */
  public of(names: readonly string[]): readonly string[] {
    const required = new ExportsMap(this.exportsField).requireFiles();
    if (required.length === 0) {
      return names;
    }
    const targets = new Set(required);
    return names.filter((name) =>
      targets.has(
        posixPath(path.posix.join(this.outDir, `${name}${COMMONJS_EXTENSION}`)),
      ),
    );
  }
}
