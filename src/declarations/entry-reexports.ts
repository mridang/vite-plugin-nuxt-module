import path from 'node:path';

import type TS from 'typescript';

/** A bundled entry: its output, and what its source exports, each export resolved through aliases. */
interface Entry {
  readonly output: string;
  readonly exports: ReadonlyMap<string, TS.Symbol>;
}

/**
 * Which bundled entry re-exports everything a source exports. The declaration bundler inlines such
 * a source into the entry's declaration (`export type * from './types'`), so a per-file
 * declaration that imports the source can import the entry's declaration instead, as the source
 * ships no declaration of its own: what `@nuxt/module-builder`'s bundler does with it too.
 */
export class EntryReexports {
  /**
   * @param ts - The compiler.
   * @param program - A program holding the entries' sources and the sources asked about.
   * @param entries - The bundled entries: their output (`module.mjs`) by their absolute source.
   */
  private constructor(
    private readonly ts: typeof TS,
    private readonly program: TS.Program,
    private readonly entries: readonly Entry[],
  ) {}

  /**
   * Reads the exports of each bundled entry.
   *
   * @param ts - The compiler.
   * @param program - A program whose root names include the entries' sources.
   * @param entries - The bundled entries: their output (`module.mjs`) by their absolute source.
   * @returns The entries' re-exports.
   */
  public static read(
    ts: typeof TS,
    program: TS.Program,
    entries: Readonly<Record<string, string>>,
  ): EntryReexports {
    const empty = new EntryReexports(ts, program, []);
    return new EntryReexports(
      ts,
      program,
      Object.entries(entries).map(([source, output]) => ({
        output,
        exports: new Map(empty.exportsOf(source)),
      })),
    );
  }

  /**
   * The output of the first entry that exports every export of `source`, the same declarations
   * under the same names.
   *
   * @param source - The absolute source.
   * @returns The entry's output, or `undefined` when none re-exports all of it.
   */
  public entryOf(source: string): string | undefined {
    const own = this.exportsOf(source);
    return own.length === 0
      ? undefined
      : this.entries.find((entry) =>
          own.every(([name, symbol]) => entry.exports.get(name) === symbol),
        )?.output;
  }

  /**
   * The exports of a source of the program: each name, with what it resolves to through aliases.
   *
   * @param source - The absolute source.
   * @returns Its exports, none when the program does not hold it.
   */
  private exportsOf(source: string): readonly (readonly [string, TS.Symbol])[] {
    const checker = this.program.getTypeChecker();
    const file = this.program.getSourceFile(path.resolve(source));
    const module = file ? checker.getSymbolAtLocation(file) : undefined;
    return (module ? checker.getExportsOfModule(module) : []).map((symbol) => [
      symbol.name,
      // eslint-disable-next-line no-bitwise -- TypeScript exposes symbol kinds only as bit flags
      symbol.flags & this.ts.SymbolFlags.Alias
        ? checker.getAliasedSymbol(symbol)
        : symbol,
    ]);
  }
}
