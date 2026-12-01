import path from 'node:path';

import { firstFound } from './exists.js';
import { PackageResolver } from './resolve.js';

/** The Sass compilers this package can drive (`sass` or `sass-embedded`), in the order they are tried. */
const SASS_COMPILERS: readonly string[] = ['sass', 'sass-embedded'];

/** The options this package passes to Sass. */
interface SassOptions {
  readonly style?: 'compressed' | 'expanded';
  readonly loadPaths?: string[];
  readonly url?: URL;
  readonly syntax?: 'scss' | 'indented';
}

/** The two Sass entry points this package uses. */
export interface Sass {
  compile(file: string, options: SassOptions): { css: string };
  compileString(source: string, options: SassOptions): { css: string };
}

/** A Sass package's module namespace: the compiler itself, or under `default`. */
interface SassModule extends Partial<Sass> {
  readonly default?: Sass;
}

/** The Sass compiler of the module being built, which the runtime's stylesheets compile with. */
export class SassCompiler {
  /**
   * @param root - The module's directory.
   */
  public constructor(private readonly root: string) {}

  /**
   * The module's own Sass compiler: the first of `sass` and `sass-embedded` it can import.
   *
   * @returns The compiler.
   * @throws {Error} When neither is installed.
   */
  public async sass(): Promise<Sass> {
    const resolver = new PackageResolver(this.root);
    const found = await firstFound(SASS_COMPILERS, async (name) => {
      const loaded = await resolver
        .import<SassModule>(name)
        .catch((): SassModule => ({}));
      return loaded.compile && loaded.compileString
        ? { compile: loaded.compile, compileString: loaded.compileString }
        : loaded.default;
    });
    if (!found) {
      throw new Error(
        `none of ${SASS_COMPILERS.join(', ')} is installed in ${this.root}: add one to its devDependencies to compile Sass`,
      );
    }
    return found;
  }

  /**
   * A `.scss` / `.sass` stylesheet compiled to CSS.
   *
   * @param file - The stylesheet.
   * @param minify - Whether to compress the CSS.
   * @returns The CSS.
   * @throws {Error} When no Sass is installed or the stylesheet does not compile.
   */
  public async compile(file: string, minify: boolean): Promise<string> {
    const sass = await this.sass();
    return sass.compile(file, {
      style: minify ? 'compressed' : 'expanded',
      loadPaths: [path.resolve(this.root, 'node_modules')],
    }).css;
  }
}
