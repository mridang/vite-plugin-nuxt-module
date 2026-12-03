import path from 'node:path';

import { RUNTIME_OUT_DIR } from './defaults.js';
import { DECLARATION_RE, SASS_RE, SourceFile } from './source-files.js';
import { SpecifierEdits } from './specifier-edits.js';
import type { TranspiledDirectory } from './transpiled-directories.js';

const RELATIVE_OR_ROOT_SPECIFIER_PATTERN = /^\.\.?(\/|$)/u;
const QUERY_OR_HASH_CHARACTER_PATTERN = /[?#]/u;
const TS_SOURCE_EXTENSION_PATTERN = /\.(?:ts|tsx|jsx|mts|cts)$/u;
const JS_EXTENSION_PATTERN = /\.[cm]?js$/u;

/**
 * Where the per-file runtime sits relative to the bundled entries. A runtime file may import a
 * source outside the runtime directory that is a bundled entry or is built per file next to it
 * (`../../utils/headers` → `utils/headers.mjs`): the import must point at what is written there.
 */
export interface SpecifierScope {
  readonly runtimeDir: string;
  /** The directory the tree is written to under `outDir` (default `runtime`). */
  readonly out?: string;
  /** The other trees, each written to its own directory under `outDir`. */
  readonly siblings?: readonly TranspiledDirectory[];
  /** Absolute source file → its output path relative to `outDir` (`utils/headers.mjs`). */
  readonly entries: Readonly<Record<string, string>>;
}

/**
 * Rewrites the relative specifiers of a runtime file as they must read in the built tree: the way
 * TypeScript's bundler resolution finds the target in the sources, written with an explicit
 * extension (`.vue` kept, `.ts` → `.js`, a directory → `dir/index.js`). With a scope, a target
 * outside the runtime directory is rewritten only when the build writes it (to where it is
 * written); anything else outside, and specifiers that are not relative or do not resolve, are left.
 */
export class SpecifierRewriter {
  /**
   * @param scope - The runtime directory and what the build writes outside it, if any.
   */
  public constructor(private readonly scope?: SpecifierScope) {}

  /**
   * One specifier, rewritten.
   *
   * @param specifier - The specifier as written.
   * @param fromFile - The source file it is written in.
   * @param lang - The language the specifier is written in: a JavaScript import of a bundled entry
   * keeps no extension when the source wrote none, as module-builder writes it.
   * @returns The specifier as it must read in the output.
   */
  public async rewrite(
    specifier: string,
    fromFile: string,
    lang: 'js' | 'dts' = 'js',
  ): Promise<string> {
    if (!RELATIVE_OR_ROOT_SPECIFIER_PATTERN.test(specifier)) {
      return specifier;
    }
    const queryAt = specifier.search(QUERY_OR_HASH_CHARACTER_PATTERN);
    const suffix = queryAt < 0 ? '' : specifier.slice(queryAt);
    const bare = suffix ? specifier.slice(0, -suffix.length) : specifier;
    const target = path.resolve(path.dirname(fromFile), bare);
    const explicit = path.extname(bare);
    const located = (file: string): string =>
      this.located(
        file,
        fromFile,
        specifier,
        suffix,
        lang === 'js' && explicit === '',
      );
    if (explicit && (await SourceFile.isFile(target))) {
      const isSourceImport =
        TS_SOURCE_EXTENSION_PATTERN.test(explicit) &&
        !DECLARATION_RE.test(bare);
      const isSassImport =
        SASS_RE.test(explicit) &&
        this.inside(target) &&
        !new SourceFile(target).isSassPartial;
      return isSourceImport || isSassImport ? located(target) : specifier;
    }
    const source = await new SourceFile(target).source();
    if (!source) {
      return specifier;
    }
    if (JS_EXTENSION_PATTERN.test(explicit) && this.inside(source)) {
      return specifier;
    }
    return located(source);
  }

  /**
   * Every static and dynamic import and re-export of a transpiled module, rewritten.
   *
   * @param code - The module's code.
   * @param fromFile - Its source file.
   * @returns The rewritten code.
   */
  public async imports(code: string, fromFile: string): Promise<string> {
    return new SpecifierEdits(code, 'js').rewrite(async (specifier) =>
      this.rewrite(specifier, fromFile),
    );
  }

  /**
   * The same for a declaration: `from "./x"`, `import("./x")`, `import "./x"`. A declaration spells
   * what it leaves as module-builder does: a `.vue` import gains `.js` (`X.vue.js`, which resolves
   * to the `X.vue.d.ts` written beside it), and an extensionless import of a source outside the
   * runtime gains `.js`, unless it names a directory.
   *
   * @param code - The declaration.
   * @param fromFile - The source file it declares.
   * @returns The rewritten declaration.
   */
  public async declarationImports(
    code: string,
    fromFile: string,
  ): Promise<string> {
    return new SpecifierEdits(code, 'dts').rewrite(async (specifier) => {
      const rewritten = await this.rewrite(specifier, fromFile, 'dts');
      if (
        rewritten !== specifier ||
        !RELATIVE_OR_ROOT_SPECIFIER_PATTERN.test(specifier) ||
        QUERY_OR_HASH_CHARACTER_PATTERN.test(specifier)
      ) {
        return rewritten;
      }
      const target = path.resolve(path.dirname(fromFile), specifier);
      if (specifier.endsWith('.vue')) {
        return (await SourceFile.isFile(target))
          ? `${specifier}.js`
          : specifier;
      }
      if (path.extname(specifier)) {
        return specifier;
      }
      const source = await new SourceFile(target).source();
      return source?.startsWith(`${target}.`) ? `${specifier}.js` : specifier;
    });
  }

  /**
   * Whether `file` lies in the runtime directory (always, without a scope).
   *
   * @param file - An absolute file.
   * @returns Whether it does.
   */
  private inside(file: string): boolean {
    return !this.scope || this.treeOf(this.scope, file) !== undefined;
  }

  /**
   * The specifier of `file` from `fromFile`: the path between where both are written when the
   * build writes both, else (inside the runtime) the path to its output name. A target the build
   * writes outside the runtime is named without its output extension when the source named it
   * without one.
   *
   * @param file - The resolved source file.
   * @param fromFile - The importing source file.
   * @param specifier - The specifier as written, kept for a target outside the runtime.
   * @param suffix - A query or hash the specifier carries.
   * @param extensionless - Whether the specifier names its target without an extension.
   * @returns The specifier.
   */
  private located(
    file: string,
    fromFile: string,
    specifier: string,
    suffix: string,
    extensionless: boolean,
  ): string {
    const relative = (relativePath: string): string =>
      (relativePath.startsWith('.') ? relativePath : `./${relativePath}`) +
      suffix;
    const from = this.builtPath(fromFile);
    const to = this.builtPath(file);
    if (from !== undefined && to !== undefined) {
      const written =
        extensionless && !this.inside(file)
          ? to.replace(JS_EXTENSION_PATTERN, '')
          : to;
      return relative(path.posix.relative(path.posix.dirname(from), written));
    }
    if (!this.inside(file)) {
      return specifier;
    }
    return relative(
      path
        .relative(path.dirname(fromFile), new SourceFile(file).outName)
        .split(path.sep)
        .join('/'),
    );
  }

  /**
   * Where source `file` is written relative to `outDir`: a runtime file under `runtime/`, a file
   * the scope names where it puts it, nothing for any other file.
   *
   * @param file - An absolute source file.
   * @returns Its output path, when the build writes it.
   */
  private builtPath(file: string): string | undefined {
    if (!this.scope) {
      return undefined;
    }
    const tree = this.treeOf(this.scope, file);
    if (tree) {
      return path.posix.join(
        tree.out,
        new SourceFile(path.relative(tree.directory, file)).outName
          .split(path.sep)
          .join('/'),
      );
    }
    return this.scope.entries[file];
  }

  /**
   * The tree that writes `file`: the runtime's, or a sibling tree's, with where it is written.
   *
   * @param scope - The scope the rewriter was given.
   * @param file - An absolute file.
   * @returns The tree, or `undefined` when no tree writes the file.
   */
  private treeOf(
    scope: SpecifierScope,
    file: string,
  ): TranspiledDirectory | undefined {
    if (file.startsWith(scope.runtimeDir + path.sep)) {
      return {
        directory: scope.runtimeDir,
        out: scope.out ?? RUNTIME_OUT_DIR,
      };
    }
    return (scope.siblings ?? []).find(({ directory }) =>
      file.startsWith(directory + path.sep),
    );
  }
}
