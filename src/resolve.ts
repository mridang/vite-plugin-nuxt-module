import { realpath } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { exists } from './exists.js';
import { ExportsMap, REQUIRE_CONDITIONS } from './exports-map.js';
import { PackageManifest } from './package-json.js';
import type TypeScript from 'typescript';

/** The TypeScript compiler module. */
type TS = typeof TypeScript;

/**
 * Resolves and loads packages the way code inside the package at `root` would: tools (TypeScript,
 * Sass, `vue-tsc`, Nuxt's CLI) are loaded from the package being built rather than from this
 * package, so each package builds with the exact version it declares.
 */
export class PackageResolver {
  /**
   * @param root - The package's directory.
   */
  public constructor(private readonly root: string) {}

  /**
   * A `require` that resolves like code inside the package.
   *
   * @returns The `require` function.
   */
  public require(): ReturnType<typeof createRequire> {
    return createRequire(path.resolve(this.root, 'package.json'));
  }

  /**
   * The installed directory of package `name`: the nearest `node_modules/<name>` from the root
   * upwards, the lookup `import` does (no `NODE_PATH`, no global folders, so a package hoisted for
   * another one is never picked up).
   *
   * @param name - The package name.
   * @returns Its directory, or `undefined` when it is not installed.
   */
  public async directory(name: string): Promise<string | undefined> {
    const depth = path.resolve(this.root).split(path.sep).length;
    const ancestors = new Set(
      Array.from({ length: depth }, (_, up) =>
        path.resolve(this.root, ...Array.from({ length: up }, () => '..')),
      ),
    );
    const candidates = Array.from(ancestors, (dir) =>
      path.join(dir, 'node_modules', name),
    );
    const present = await Promise.all(
      candidates.map(async (candidate) =>
        exists(path.join(candidate, 'package.json')),
      ),
    );
    return candidates.find((_, index) => present[index]);
  }

  /**
   * {@link directory} as its real path: under pnpm's symlinked layout a package's own
   * dependencies are found only from there.
   *
   * @param name - The package name.
   * @returns Its real directory, or `undefined` when it is not installed.
   */
  public async realDirectory(name: string): Promise<string | undefined> {
    const dir = await this.directory(name);
    return dir === undefined ? undefined : realpath(dir);
  }

  /**
   * The file `specifier` loads, resolved the way `import` does: through the package's `exports`
   * (a package that exports only a `require` condition included), else its `main` and layout.
   *
   * @param specifier - A bare specifier.
   * @returns The absolute file.
   * @throws {Error} When the package is not installed or does not export the subpath.
   */
  public async resolve(specifier: string): Promise<string> {
    const { name, subpath } = ExportsMap.specifier(specifier);
    const dir = await this.directory(name);
    if (dir === undefined) {
      throw new Error(`cannot find package ${name} from ${this.root}`);
    }
    if (subpath === './package.json') {
      return path.join(dir, 'package.json');
    }
    const manifest = await PackageManifest.read(dir);
    if (manifest.exports !== undefined) {
      const exportsMap = new ExportsMap(manifest.exports);
      const target =
        exportsMap.target(subpath) ??
        exportsMap.target(subpath, REQUIRE_CONDITIONS);
      if (target === undefined) {
        throw new Error(
          `${name} does not export ${subpath} (from ${this.root})`,
        );
      }
      return path.resolve(dir, target);
    }
    return this.require().resolve(
      subpath === '.' ? dir : path.join(dir, subpath),
    );
  }

  /**
   * {@link resolve}, or `undefined` when the package is not installed or does not export it.
   *
   * @param specifier - A bare specifier.
   * @returns The absolute file, when it resolves.
   */
  public async find(specifier: string): Promise<string | undefined> {
    try {
      return await this.resolve(specifier);
    } catch {
      return undefined;
    }
  }

  /**
   * Imports `specifier` from the package.
   *
   * @param specifier - A bare specifier.
   * @returns The module's namespace.
   * @throws {Error} When it cannot be resolved or loaded.
   */
  public async import<T = unknown>(specifier: string): Promise<T> {
    const file = await this.resolve(specifier);
    // eslint-disable-next-line no-unsanitized/method, @typescript-eslint/no-unsafe-type-assertion -- the specifier is a tool the package declares, and the caller names the type of that module, which a dynamic import cannot check
    return (await import(pathToFileURL(file).href)) as T;
  }

  /**
   * The TypeScript compiler the package declares (CommonJS, so loaded synchronously).
   *
   * @returns The compiler.
   * @throws {Error} When the package has no TypeScript installed.
   */
  public async typescript(): Promise<TS> {
    const file = await this.resolve('typescript');
    // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- require returns the compiler installed in the package being built, and nothing can check that it is the version the types describe
    return this.require()(file) as TS;
  }

  /**
   * {@link typescript}, else the TypeScript this package resolves (an optional peer), for work
   * that does not depend on the version, like reading a tsconfig file as text.
   *
   * @returns The compiler.
   */
  public async anyTypeScript(): Promise<TS> {
    return (await this.find('typescript')) === undefined
      ? // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- require returns the optional peer compiler this package resolves, and nothing can check that it is the version the types describe
        (createRequire(import.meta.url)('typescript') as TS)
      : this.typescript();
  }
}
