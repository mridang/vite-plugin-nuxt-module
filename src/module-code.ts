import { stat } from 'node:fs/promises';
import path from 'node:path';

import { exists, firstFound } from './exists.js';

/** A script file, declarations included. */
export const SCRIPT_PATTERN = /\.[cm]?[jt]sx?$/u;
/** A declaration file of a script. */
const DECLARATION_PATTERN = /\.d\.[cm]?ts$/u;
/** A relative specifier. */
export const RELATIVE_PATTERN = /^\.\.?(?:\/|$)/u;
/** A path inside `node_modules`. */
export const NODE_MODULES_PATTERN = /[\\/]node_modules[\\/]/u;
/** A path inside a `.nuxt` directory. */
export const NUXT_BUILD_DIR_PATTERN = /[\\/]\.nuxt(?:[\\/]|$)/u;
/** The first directories of a module root that hold someone else's code: a playground, docs, tests, fixtures, examples. */
const FOREIGN_DIR_PATTERN =
  /^(?:playgrounds?(?:-.*)?|docs|tests?|fixtures|examples?|node_modules)$/u;
/** A JavaScript extension, which a TypeScript source may stand behind. */
const JS_EXTENSION_PATTERN = /\.([cm]?)js(x?)$/u;
/** The extensions a specifier without one is probed with, in order. */
const SCRIPT_EXTENSIONS: readonly string[] = [
  '.ts',
  '.mts',
  '.cts',
  '.tsx',
  '.js',
  '.mjs',
  '.cjs',
  '.jsx',
];

/**
 * The paths of a module's own code, as `@nuxt/module-builder` 2 tells module code from everything
 * else under the module root.
 */
export class ModuleCode {
  /**
   * Whether `file` is `dir` or inside it.
   *
   * @param dir - The directory.
   * @param file - The path.
   * @returns Whether it is inside.
   */
  public static isInside(dir: string, file: string): boolean {
    const subpath = path.relative(dir, file);
    return (
      subpath !== '..' &&
      !subpath.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(subpath)
    );
  }

  /**
   * Whether `file` belongs to the module in `dir`: inside it, outside its playground, docs, test,
   * fixture and example directories and `node_modules`, and not in another app's `.nuxt`.
   *
   * @param file - The file.
   * @param dir - The module root.
   * @returns Whether it is module code.
   */
  public static isModuleFile(file: string, dir: string): boolean {
    const first = path.relative(dir, file).split(path.sep)[0] ?? '';
    return (
      ModuleCode.isInside(dir, file) &&
      !FOREIGN_DIR_PATTERN.test(first) &&
      !NODE_MODULES_PATTERN.test(file) &&
      !ModuleCode.isForeignBuildFile(file, dir)
    );
  }

  /**
   * Whether `file` is a script other than a declaration.
   *
   * @param file - The file.
   * @returns Whether it is a source script.
   */
  public static isSourceScript(file: string): boolean {
    return SCRIPT_PATTERN.test(file) && !DECLARATION_PATTERN.test(file);
  }

  /**
   * The relative specifier from the directory of `from` to `to`, with forward slashes.
   *
   * @param from - The importing file.
   * @param to - The imported file.
   * @returns The specifier.
   */
  public static relativeSpecifier(from: string, to: string): string {
    const relative = path
      .relative(path.dirname(from), to)
      .split(path.sep)
      .join('/');
    return RELATIVE_PATTERN.test(relative) ? relative : `./${relative}`;
  }

  /**
   * The source file a specifier's path refers to: the path as written, its TypeScript counterpart
   * for a `.js`-suffixed path, the path with each source extension, then an `index` file.
   *
   * @param file - The absolute path the specifier names.
   * @returns The file, when one exists.
   */
  public static async probe(file: string): Promise<string | undefined> {
    if (await ModuleCode.isFile(file)) {
      return file;
    }
    const source = file.replace(JS_EXTENSION_PATTERN, '.$1ts$2');
    if (source !== file && (await exists(source))) {
      return source;
    }
    if (file.endsWith('.js') && (await exists(`${source}x`))) {
      return `${source}x`;
    }
    return (
      (await firstFound(SCRIPT_EXTENSIONS, async (extension) =>
        (await exists(file + extension)) ? file + extension : undefined,
      )) ??
      firstFound(SCRIPT_EXTENSIONS, async (extension) => {
        const index = path.resolve(file, `index${extension}`);
        return (await exists(index)) ? index : undefined;
      })
    );
  }

  /**
   * Whether `file` exists and is a file.
   *
   * @param file - The path.
   * @returns Whether it is a file.
   */
  private static async isFile(file: string): Promise<boolean> {
    return stat(file)
      .then((stats) => stats.isFile())
      .catch(() => false);
  }

  /**
   * Whether `file` lies in a `.nuxt` other than the one of `dir`.
   *
   * @param file - The file.
   * @param dir - The module root.
   * @returns Whether it was generated for another app.
   */
  private static isForeignBuildFile(file: string, dir: string): boolean {
    return (
      NUXT_BUILD_DIR_PATTERN.test(file) &&
      !ModuleCode.isInside(path.join(dir, '.nuxt'), file)
    );
  }
}
