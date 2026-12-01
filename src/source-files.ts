import { stat } from 'node:fs/promises';
import path from 'node:path';

const TS_JSX_EXTENSION_PATTERN = /\.(ts|tsx|jsx)$/u;
const MTS_EXTENSION_PATTERN = /\.mts$/u;
const CTS_EXTENSION_PATTERN = /\.cts$/u;
const JS_EXTENSION_PATTERN = /\.[cm]?js$/u;

/** A declaration file name. */
export const DECLARATION_RE = /\.d\.[cm]?ts$/u;

/** A Sass stylesheet, compiled to `.css` in the runtime output. */
export const SASS_RE = /\.s[ac]ss$/u;

/** Source extensions a relative specifier may leave out, in resolution order. */
const SOURCE_EXTENSIONS: readonly string[] = [
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.vue',
];

/** TypeScript extensions a `.js` specifier can stand for (TS NodeNext style: `./x.js` for `x.ts`). */
const TS_EXTENSIONS: readonly string[] = ['.ts', '.tsx', '.mts', '.cts'];

/** A source file of the module being built, and where the per-file build writes it. */
export class SourceFile {
  /**
   * @param file - The file's path.
   */
  public constructor(private readonly file: string) {}

  /**
   * Whether the file is a Sass partial (`_vars.scss`): only ever `@use`d, never compiled or
   * shipped on its own.
   *
   * @returns Whether it is.
   */
  public get isSassPartial(): boolean {
    return SASS_RE.test(this.file) && path.basename(this.file).startsWith('_');
  }

  /**
   * Where the file lands in the runtime output (`.ts` → `.js`, Sass → `.css`, `.vue` and other
   * assets keep their name, declarations are shipped as they are).
   *
   * @returns The output path, in the same form as the file's.
   */
  public get outName(): string {
    if (DECLARATION_RE.test(this.file)) {
      return this.file;
    }
    return this.file
      .replace(TS_JSX_EXTENSION_PATTERN, '.js')
      .replace(MTS_EXTENSION_PATTERN, '.mjs')
      .replace(CTS_EXTENSION_PATTERN, '.cjs')
      .replace(SASS_RE, '.css');
  }

  /**
   * The source file a relative import resolved to this path names, the way TypeScript's bundler
   * resolution finds it: the file as written, its TypeScript source when written as `.js`, else
   * with each source extension, else as a directory's index.
   *
   * @returns The source file, or `undefined` when none exists.
   */
  public async source(): Promise<string | undefined> {
    if (await SourceFile.isFile(this.file)) {
      return this.file;
    }
    if (JS_EXTENSION_PATTERN.test(this.file)) {
      const found = await SourceFile.first(
        TS_EXTENSIONS.map((extension) =>
          this.file.replace(JS_EXTENSION_PATTERN, extension),
        ),
      );
      if (found) {
        return found;
      }
    }
    return (
      (await SourceFile.first(
        SOURCE_EXTENSIONS.map((extension) => this.file + extension),
      )) ??
      (await SourceFile.first(
        SOURCE_EXTENSIONS.map((extension) =>
          path.join(this.file, `index${extension}`),
        ),
      ))
    );
  }

  /**
   * Whether `file` is a file.
   *
   * @param file - A path.
   * @returns Whether it exists and is a file.
   */
  public static async isFile(file: string): Promise<boolean> {
    return stat(file)
      .then((info) => info.isFile())
      .catch(() => false);
  }

  /**
   * The first of `files` that is a file, in order.
   *
   * @param files - Candidate paths.
   * @returns The first that exists, if any.
   */
  private static async first(
    files: readonly string[],
  ): Promise<string | undefined> {
    const found = await Promise.all(
      files.map(async (file) => SourceFile.isFile(file)),
    );
    return files.find((_, index) => found[index]);
  }
}
