import path from 'node:path';

import { SCRIPT_RE } from './runtime-importers.js';
import { DECLARATION_RE, SourceFile } from './source-files.js';
import { SpecifierEdits } from './specifier-edits.js';
import type { Importer } from './runtime-importers.js';
import type { ScriptTranspiler } from './script-transpiler.js';

const RELATIVE_SPECIFIER_PATTERN = /^\.\.?\//u;
const QUERY_OR_HASH_PATTERN = /[?#]/u;

/** Where the runtime sits among the module's sources. */
export interface OutsideSourcesOptions {
  readonly runtimeDir: string;
  /** The other trees' directories (absolute): their files are written by their own build. */
  readonly siblings?: readonly string[];
  /** Bundled entries by output name, files absolute. */
  readonly entry: Readonly<Record<string, string>>;
  readonly extension: string;
  /** The directory holding the module's sources (absolute). */
  readonly sourceRoot: string;
}

/**
 * The script sources outside the runtime directory that the runtime loads, directly or through
 * one another, each mapped to where it is written: its path relative to the
 * source root, with the bundled entries' extension (`src/utils/headers.ts` → `utils/headers.mjs`),
 * what `nuxt-module-build` writes for them. Without them the runtime's import of
 * `../../utils/headers` dangles in the consuming app. Only imports the transpiled code keeps are
 * followed: a source reached through type-only imports is never loaded, so neither is it written,
 * as `nuxt-module-build` writes none. Bundled entries are left out (an import of one points at its
 * output), and so is anything that is not a script.
 */
export class OutsideSources {
  /**
   * @param options - Where the runtime sits among the sources.
   * @param transpiler - Transpiles a source the way it is written.
   */
  public constructor(
    private readonly options: OutsideSourcesOptions,
    private readonly transpiler: ScriptTranspiler,
  ) {}

  /**
   * Follows the imports of `importers` out of the runtime directory.
   *
   * @param importers - The runtime's scripts and component script blocks.
   * @returns Each absolute source file mapped to its output path.
   * @throws {Error} When the runtime imports a script outside the source root, which has nowhere to be written.
   */
  public async collect(
    importers: readonly Importer[],
  ): Promise<Readonly<Record<string, string>>> {
    const found = await importers.reduce<Promise<ReadonlyMap<string, string>>>(
      async (previous, importer) =>
        this.visit(importer.file, importer.code, await previous),
      Promise.resolve(new Map<string, string>()),
    );
    return Object.fromEntries(found);
  }

  /**
   * Adds what one module imports from outside the runtime, then what those sources import.
   *
   * @param importer - The importing file.
   * @param code - Its JavaScript.
   * @param outside - The sources found so far.
   * @returns The sources found so far, with these.
   */
  private async visit(
    importer: string,
    code: string,
    outside: ReadonlyMap<string, string>,
  ): Promise<ReadonlyMap<string, string>> {
    const specifiers = await OutsideSources.relativeImports(code);
    const sources = await Promise.all(
      specifiers.map(async (specifier) =>
        new SourceFile(
          path.resolve(path.dirname(importer), specifier),
        ).source(),
      ),
    );
    return sources.reduce<Promise<ReadonlyMap<string, string>>>(
      async (previous, source) => {
        const sofar = await previous;
        if (!source || !this.isOutsideScript(source) || sofar.has(source)) {
          return sofar;
        }
        const next = new Map([...sofar, [source, this.outputOf(source)]]);
        return this.visit(
          source,
          await this.transpiler.transpile(source),
          next,
        );
      },
      Promise.resolve(outside),
    );
  }

  /**
   * Whether `source` is a script of its own: not in a tree the build writes, not a bundled entry, not a
   * declaration.
   *
   * @param source - An absolute file.
   * @returns Whether it is.
   */
  private isOutsideScript(source: string): boolean {
    const trees = [this.options.runtimeDir, ...(this.options.siblings ?? [])];
    return (
      !trees.some((directory) => source.startsWith(directory + path.sep)) &&
      !Object.values(this.options.entry).includes(source) &&
      !DECLARATION_RE.test(source) &&
      SCRIPT_RE.test(source)
    );
  }

  /**
   * Where an outside source is written, relative to the output directory.
   *
   * @param source - An absolute file.
   * @returns Its output path.
   * @throws {Error} When it lies outside the source root.
   */
  private outputOf(source: string): string {
    const relativePath = path.relative(this.options.sourceRoot, source);
    if (relativePath.startsWith('..') || path.isAbsolute(relativePath)) {
      throw new Error(
        `nuxtModule: the runtime imports ${source}, which lies outside the source root ${this.options.sourceRoot} and so has nowhere to be written`,
      );
    }
    return relativePath
      .replace(SCRIPT_RE, this.options.extension)
      .split(path.sep)
      .join('/');
  }

  /**
   * The relative specifiers JavaScript imports or re-exports.
   *
   * @param code - The JavaScript.
   * @returns The specifiers, without a query or hash.
   */
  private static async relativeImports(
    code: string,
  ): Promise<readonly string[]> {
    const specifiers = await new SpecifierEdits(code, 'js').specifiers();
    return specifiers
      .filter((specifier) => RELATIVE_SPECIFIER_PATTERN.test(specifier))
      .map(
        (specifier) =>
          specifier.split(QUERY_OR_HASH_PATTERN, 1)[0] ?? specifier,
      );
  }
}
