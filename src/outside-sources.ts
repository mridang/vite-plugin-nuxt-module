import path from 'node:path';

import { DeclarationEmit } from './declaration-emit.js';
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
 * as `nuxt-module-build` writes none. What the declarations import is followed apart
 * ({@link OutsideSources.declared}): a source only they reach ships its declaration alone. Bundled
 * entries are left out (an import of one points at its output), and so is anything that is not a
 * script.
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
   * The sources outside the runtime that the emitted declarations of `inputs` import, directly or
   * through one another, and that `inputs` leave out: sources the runtime reaches only for their
   * types, whose JavaScript is never loaded but whose declarations a consumer reads
   * (`utils/headers.d.mts` importing `../types/headers.js`). Each is mapped to where its JavaScript
   * would be written, so its declaration is written next to it and imports of it point there.
   *
   * @param inputs - The absolute files declared: the runtime's and the sources it loads.
   * @param emitted - What the compiler emitted, by absolute declaration file.
   * @returns Each further absolute source mapped to its output path.
   * @throws {Error} When a declaration imports a script outside the source root.
   */
  public async declared(
    inputs: readonly string[],
    emitted: ReadonlyMap<string, string>,
  ): Promise<Readonly<Record<string, string>>> {
    const known = new Set(inputs);
    const found = await inputs.reduce<Promise<ReadonlyMap<string, string>>>(
      async (previous, input) =>
        this.visitDeclaration(input, emitted, known, await previous),
      Promise.resolve(new Map<string, string>()),
    );
    return Object.fromEntries(found);
  }

  /**
   * Adds the sources one emitted declaration imports from outside the runtime, then theirs.
   *
   * @param input - The declared file.
   * @param emitted - What the compiler emitted, by absolute declaration file.
   * @param known - The files already declared.
   * @param outside - The sources found so far.
   * @returns The sources found so far, with these.
   */
  private async visitDeclaration(
    input: string,
    emitted: ReadonlyMap<string, string>,
    known: ReadonlySet<string>,
    outside: ReadonlyMap<string, string>,
  ): Promise<ReadonlyMap<string, string>> {
    const text = emitted.get(DeclarationEmit.fileOf(input));
    const sources = await this.resolved(
      input,
      text === undefined
        ? []
        : await OutsideSources.relativeImports(text, 'dts'),
    );
    return sources.reduce<Promise<ReadonlyMap<string, string>>>(
      async (previous, source) => {
        const sofar = await previous;
        return known.has(source) || sofar.has(source)
          ? sofar
          : this.visitDeclaration(
              source,
              emitted,
              known,
              new Map([...sofar, [source, this.outputOf(source)]]),
            );
      },
      Promise.resolve(outside),
    );
  }

  /**
   * The outside scripts `specifiers` of `importer` resolve to.
   *
   * @param importer - The importing file.
   * @param specifiers - Its relative specifiers.
   * @returns The absolute sources, those that are not outside scripts left out.
   */
  private async resolved(
    importer: string,
    specifiers: readonly string[],
  ): Promise<readonly string[]> {
    const sources = await Promise.all(
      specifiers.map(async (specifier) =>
        new SourceFile(
          path.resolve(path.dirname(importer), specifier),
        ).source(),
      ),
    );
    return sources.filter(
      (source): source is string =>
        source !== undefined && this.isOutsideScript(source),
    );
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
    const sources = await this.resolved(
      importer,
      await OutsideSources.relativeImports(code, 'js'),
    );
    return sources.reduce<Promise<ReadonlyMap<string, string>>>(
      async (previous, source) => {
        const sofar = await previous;
        if (sofar.has(source)) {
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
   * The relative specifiers a module imports or re-exports.
   *
   * @param code - The module: JavaScript, or a declaration.
   * @param lang - Which of the two it is.
   * @returns The specifiers, without a query or hash.
   */
  private static async relativeImports(
    code: string,
    lang: 'js' | 'dts',
  ): Promise<readonly string[]> {
    const specifiers = await new SpecifierEdits(code, lang).specifiers();
    return specifiers
      .filter((specifier) => RELATIVE_SPECIFIER_PATTERN.test(specifier))
      .map(
        (specifier) =>
          specifier.split(QUERY_OR_HASH_PATTERN, 1)[0] ?? specifier,
      );
  }
}
