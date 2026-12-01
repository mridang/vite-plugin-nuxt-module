import path from 'node:path';
import { minifySync } from 'rolldown/utils';
import ts from 'typescript';

/** How a file of one build compares with the same file of the other. */
export type Equivalence = 'identical' | 'equivalent' | 'different';

const SCRIPT_EXTENSIONS = new Set([
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.mts',
  '.cts',
  '.jsx',
  '.tsx',
]);
const JS_EXTENSIONS = new Set(['.js', '.mjs', '.cjs']);
const RELATIVE_PATTERN = /^\.\.?\//u;
const CLOSERS = new Set([')', ']', '}']);
const SCRIPT_BLOCK_PATTERN = /<script([^>]*)>([\s\S]*?)<\/script>/gu;
const STYLE_BLOCK_PATTERN = /<style[^>]*>[\s\S]*?<\/style>/gu;
const COMMENT_PATTERN = /\/\*[\s\S]*?\*\//gu;
const HTML_COMMENT_PATTERN = /<!--[\s\S]*?-->/gu;
const WHITESPACE_PATTERN = /\s+/gu;
const EMPTY_EXPORT_PATTERN = /export\s*\{\s*\};?/gu;

/**
 * Compares a file `@nuxt/module-builder` wrote with the one the plugin wrote at the same path.
 * Files that differ only in formatting are `equivalent`: whitespace, comments, quotes, semicolons,
 * trailing commas, an empty `export {}`, `void 0` for `undefined`, relative specifiers that name
 * the same file, `#app` written as `nuxt/app` in a declaration, and, for JavaScript, anything Oxc's
 * minifier folds to the same code (string concatenation, literal forms, parentheses).
 */
export class FileEquivalence {
  /**
   * @param file - The file's path relative to `dist/`.
   */
  public constructor(private readonly file: string) {}

  /**
   * Classifies the two versions of the file.
   *
   * @param baseline - The `@nuxt/module-builder` version.
   * @param plugin - The plugin's version.
   * @returns Whether they are identical, equivalent, or different.
   */
  public compare(baseline: Buffer, plugin: Buffer): Equivalence {
    if (baseline.equals(plugin)) {
      return 'identical';
    }
    return this.normalized(String(baseline)) === this.normalized(String(plugin))
      ? 'equivalent'
      : 'different';
  }

  /**
   * The file's text with every difference that is formatting only taken out.
   *
   * @param text - The file's text.
   * @returns Its normal form.
   */
  private normalized(text: string): string {
    const extension = path.extname(this.file);
    if (extension === '.css') {
      return text
        .replaceAll(COMMENT_PATTERN, '')
        .replaceAll(WHITESPACE_PATTERN, '')
        .replaceAll(';}', '}');
    }
    if (extension === '.vue') {
      return this.component(text);
    }
    if (!SCRIPT_EXTENSIONS.has(extension)) {
      return text;
    }
    return JS_EXTENSIONS.has(extension)
      ? this.minified(text, this.file)
      : this.tokens(text);
  }

  /**
   * A component's script blocks minified and its template and styles without whitespace or comments.
   *
   * @param text - The component's source.
   * @returns Its normal form.
   */
  private component(text: string): string {
    const scripts = Array.from(
      text.matchAll(SCRIPT_BLOCK_PATTERN),
      ([, attributes = '', body = '']) =>
        `${attributes.replaceAll(WHITESPACE_PATTERN, ' ').trim()}|${this.minified(body, attributes.includes('ts') ? 'block.ts' : 'block.js')}`,
    );
    const rest = text
      .replaceAll(SCRIPT_BLOCK_PATTERN, '')
      .replaceAll(STYLE_BLOCK_PATTERN, (block) =>
        block.replaceAll(COMMENT_PATTERN, ''),
      )
      .replaceAll(HTML_COMMENT_PATTERN, '')
      .replaceAll('void 0', 'undefined')
      .replaceAll(WHITESPACE_PATTERN, '');
    return JSON.stringify([scripts, rest]);
  }

  /**
   * The token stream of code minified by Oxc without renaming, or of the code itself when it does
   * not parse.
   *
   * @param code - The code.
   * @param name - The file name the parser takes its language from.
   * @returns Its normal form.
   */
  private minified(code: string, name: string): string {
    try {
      return this.tokens(
        minifySync(name, code, {
          compress: true,
          mangle: false,
        }).code.replaceAll(EMPTY_EXPORT_PATTERN, ''),
      );
    } catch {
      return this.tokens(code);
    }
  }

  /**
   * The code's tokens without trivia, with quotes, semicolons, trailing commas, `export {}` and
   * `void 0` normalized, relative specifiers resolved against the file, and `nuxt/app` as `#app`.
   *
   * @param code - The code.
   * @returns The tokens joined by spaces.
   */
  private tokens(code: string): string {
    const scanner = ts.createScanner(
      ts.ScriptTarget.Latest,
      true,
      ts.LanguageVariant.Standard,
      code,
    );
    const raw: string[] = [];
    for (
      let kind = scanner.scan();
      kind !== ts.SyntaxKind.EndOfFileToken;
      kind = scanner.scan()
    ) {
      raw.push(this.token(kind, scanner));
    }
    const kept = raw.filter((token, index) => {
      const next = raw[index + 1] ?? '';
      return token !== ';' && !(token === ',' && CLOSERS.has(next));
    });
    return kept
      .join(' ')
      .replaceAll('export { }', '')
      .replaceAll('void 0', 'undefined')
      .replaceAll('S:"nuxt/app"', 'S:"#app"')
      .replaceAll(WHITESPACE_PATTERN, ' ')
      .trim();
  }

  /**
   * One token's text, with a string literal's quotes normalized and a relative specifier resolved.
   *
   * @param kind - The token's kind.
   * @param scanner - The scanner positioned on it.
   * @returns The token as it is compared.
   */
  private token(kind: ts.SyntaxKind, scanner: ts.Scanner): string {
    if (
      kind !== ts.SyntaxKind.StringLiteral &&
      kind !== ts.SyntaxKind.NoSubstitutionTemplateLiteral
    ) {
      return scanner.getTokenText();
    }
    const value = scanner.getTokenValue();
    const resolved = RELATIVE_PATTERN.test(value)
      ? `@/${path.posix.normalize(path.posix.join(path.posix.dirname(this.file), value))}`
      : value;
    return `S:${JSON.stringify(resolved)}`;
  }
}
