/* eslint-disable no-bitwise -- TypeScript's checker exposes symbol and type kinds only as bit flags */
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import ts from 'typescript';

import { compareText } from './compare-text.js';

const JS_ENTRY_PATTERN = /\.[cm]?js$/u;
const JS_EXTENSION_PATTERN = /\.js$/u;
const MJS_EXTENSION_PATTERN = /\.mjs$/u;
const CJS_EXTENSION_PATTERN = /\.cjs$/u;
const TYPE_ENTRIES: readonly string[] = ['types.d.mts', 'types.d.ts'];
const FORMAT = ts.TypeFormatFlags.NoTruncation;

/** What a module's bundled entries export, as TypeScript reads them, per top-level output file. */
export interface Surface {
  /** Each JavaScript entry's exports and the types TypeScript infers for them. */
  readonly exports: Readonly<Record<string, readonly string[]>>;
  /** Each declaration entry's exports and their types, `types.d.mts` included. */
  readonly types: Readonly<Record<string, readonly string[]>>;
}

/**
 * The public surface of a built module: every top-level JavaScript entry of its output, its
 * declaration file, and the types entry, each read by the TypeScript checker as a consumer resolves
 * it (`NodeNext`), with each export named and its type printed, type properties expanded one level.
 */
export class EntrySurface {
  /**
   * @param repository - The module's repository; its `dist/` holds the build being read, so its
   * dependencies resolve.
   */
  public constructor(private readonly repository: string) {}

  /**
   * Reads every entry of the output.
   *
   * @returns The exports of the JavaScript entries and of their declarations.
   */
  public async read(): Promise<Surface> {
    const output = path.join(this.repository, 'dist');
    const top = await readdir(output);
    const scripts = top
      .filter((file) => JS_ENTRY_PATTERN.test(file))
      .toSorted(compareText);
    const declarations = new Set([
      ...scripts.map((file) =>
        file
          .replace(JS_EXTENSION_PATTERN, '.d.ts')
          .replace(MJS_EXTENSION_PATTERN, '.d.mts')
          .replace(CJS_EXTENSION_PATTERN, '.d.cts'),
      ),
      ...TYPE_ENTRIES.filter((file) => top.includes(file)),
    ]);
    const listing = (
      files: Iterable<string>,
    ): Record<string, readonly string[]> =>
      Object.fromEntries(
        Array.from(files, (file) => [
          file,
          top.includes(file)
            ? this.exportsOf(path.join(output, file))
            : ['(missing)'],
        ]),
      );
    return { exports: listing(scripts), types: listing(declarations) };
  }

  /**
   * One file's exports and their types, sorted.
   *
   * @param file - The absolute file.
   * @returns A line per export.
   */
  private exportsOf(file: string): readonly string[] {
    const program = ts.createProgram({
      rootNames: [file],
      options: {
        allowJs: true,
        noEmit: true,
        module: ts.ModuleKind.NodeNext,
        moduleResolution: ts.ModuleResolutionKind.NodeNext,
        target: ts.ScriptTarget.ES2022,
        skipLibCheck: true,
        types: [],
      },
    });
    const checker = program.getTypeChecker();
    const source = program.getSourceFile(file);
    const symbol = source && checker.getSymbolAtLocation(source);
    if (!symbol) {
      return ['(no module symbol)'];
    }
    const declaration = !JS_ENTRY_PATTERN.test(file);
    return checker
      .getExportsOfModule(symbol)
      .map(
        (exported) =>
          `${exported.name}: ${this.describe(checker, exported, declaration)}`,
      )
      .map((line) => line.split(this.repository).join('<module>'))
      .toSorted(compareText);
  }

  /**
   * An export's value type and, for a type, its declared type with its properties.
   *
   * @param checker - The program's checker.
   * @param exported - The export's symbol.
   * @param declaration - Whether the file is a declaration file.
   * @returns The export's description.
   */
  private describe(
    checker: ts.TypeChecker,
    exported: ts.Symbol,
    declaration: boolean,
  ): string {
    const symbol =
      (exported.flags & ts.SymbolFlags.Alias) === 0
        ? exported
        : checker.getAliasedSymbol(exported);
    const node = symbol.valueDeclaration ?? symbol.declarations?.[0];
    const isValue = (symbol.flags & ts.SymbolFlags.Value) !== 0;
    const value =
      isValue && node
        ? [
            `value ${checker.typeToString(checker.getTypeOfSymbolAtLocation(symbol, node), undefined, FORMAT)}`,
          ]
        : [];
    const isType =
      (symbol.flags & ts.SymbolFlags.Type) !== 0 && (declaration || !isValue);
    if (!isType) {
      return value.join(' | ') || '(unknown)';
    }
    const type = checker.getDeclaredTypeOfSymbol(symbol);
    const expandable =
      (type.flags & (ts.TypeFlags.Object | ts.TypeFlags.Intersection)) !== 0;
    const members = (expandable ? checker.getPropertiesOfType(type) : [])
      .map((property) => {
        const at = property.valueDeclaration ?? property.declarations?.[0];
        const propertyType = at
          ? checker.getTypeOfSymbolAtLocation(property, at)
          : checker.getTypeOfSymbol(property);
        const optional =
          (property.flags & ts.SymbolFlags.Optional) === 0 ? '' : '?';
        return `${property.name}${optional}: ${checker.typeToString(propertyType, undefined, FORMAT)}`;
      })
      .toSorted(compareText);
    const body = members.length > 0 ? ` {${members.join('; ')}}` : '';
    return [
      ...value,
      `type ${checker.typeToString(type, undefined, FORMAT)}${body}`,
    ].join(' | ');
  }
}
/* eslint-enable no-bitwise -- end of the flag checks */
