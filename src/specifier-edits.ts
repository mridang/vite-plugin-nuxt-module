import { parse } from 'vite';

const QUOTE_OR_BACKSLASH_PATTERN = /['"\\]/u;

/** An ESTree node, as far as the specifier walk reads it. */
interface AstNode {
  readonly type?: string;
  readonly start?: number;
  readonly end?: number;
  readonly source?: AstNode | null;
  readonly value?: unknown;
  readonly name?: string;
  readonly callee?: AstNode;
  readonly arguments?: readonly AstNode[];
}

/** Node types whose `source` is a module specifier: imports, re-exports, `import()` and `import("x").T` types. */
const IMPORTING_NODES: ReadonlySet<string> = new Set([
  'ImportDeclaration',
  'ExportAllDeclaration',
  'ExportNamedDeclaration',
  'ImportExpression',
  'TSImportType',
]);

/** The function a CommonJS module imports through: its first argument is a module specifier. */
const REQUIRE = 'require';

/** The language the parser reads a module as. */
export type ParserLang = 'js' | 'jsx' | 'ts' | 'tsx' | 'dts';

/** One replacement of a source range. */
export interface Edit {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

/** A specifier found in the code, and where its string literal is. */
interface Found {
  readonly start: number;
  readonly end: number;
  readonly value: string;
}

/** What a specifier is rewritten to: the new specifier, or nothing to leave it. */
export type SpecifierMap = (
  specifier: string,
) => string | undefined | Promise<string | undefined>;

/**
 * The module specifiers of a module (a JS module, or a declaration with `lang: "dts"`): every
 * static and dynamic import, re-export and import type, found with the parser, never by pattern.
 */
export class SpecifierEdits {
  /**
   * @param code - The module's code.
   * @param lang - The language it is parsed as.
   */
  public constructor(
    private readonly code: string,
    private readonly lang: ParserLang,
  ) {}

  /**
   * The edits that rewrite the specifiers `map` changes, each keeping the quote it had.
   *
   * @param map - What each specifier becomes.
   * @returns The edits.
   */
  public async edits(map: SpecifierMap): Promise<readonly Edit[]> {
    const { program } = await parse('module.ts', this.code, {
      lang: this.lang,
    });
    const found = SpecifierEdits.visit(program.body);
    const mapped = await Promise.all(
      found.map(async (item) => map(item.value)),
    );
    return found.flatMap((item, index) => {
      const next = mapped[index];
      return next !== undefined && next !== item.value
        ? [
            {
              start: item.start,
              end: item.end,
              text: SpecifierEdits.quoted(
                this.code.slice(item.start, item.end),
                next,
              ),
            },
          ]
        : [];
    });
  }

  /**
   * Every specifier of the module, in source order.
   *
   * @returns The specifiers.
   */
  public async specifiers(): Promise<readonly string[]> {
    const { program } = await parse('module.ts', this.code, {
      lang: this.lang,
    });
    return SpecifierEdits.visit(program.body).map((found) => found.value);
  }

  /**
   * The code with every specifier `map` changes rewritten.
   *
   * @param map - What each specifier becomes.
   * @returns The rewritten code.
   */
  public async rewrite(map: SpecifierMap): Promise<string> {
    return SpecifierEdits.apply(this.code, await this.edits(map));
  }

  /**
   * `code` with `edits` applied.
   *
   * @param code - The code.
   * @param edits - Non-overlapping replacements.
   * @returns The edited code.
   */
  public static apply(code: string, edits: readonly Edit[]): string {
    return edits
      .toSorted((a, b) => b.start - a.start)
      .reduce(
        (text, edit) =>
          text.slice(0, edit.start) + edit.text + text.slice(edit.end),
        code,
      );
  }

  /**
   * Every specifier under an AST value.
   *
   * @param value - A node, a list of nodes, or anything else.
   * @returns The specifiers found, in source order.
   */
  private static visit(value: unknown): readonly Found[] {
    if (!value || typeof value !== 'object') {
      return [];
    }
    if (Array.isArray(value)) {
      return value.flatMap((item) => SpecifierEdits.visit(item));
    }
    const node: AstNode = value;
    const source = SpecifierEdits.source(node);
    const own =
      typeof source?.value === 'string' &&
      source.start !== undefined &&
      source.end !== undefined
        ? [{ start: source.start, end: source.end, value: source.value }]
        : [];
    return [
      ...own,
      ...Object.entries(node).flatMap(([key, child]) =>
        key !== 'source' || !source ? SpecifierEdits.visit(child) : [],
      ),
    ];
  }

  /**
   * The node holding a node's module specifier: the `source` of an import, re-export, `import()`
   * or import type, or the first argument of a CommonJS `require()` call.
   *
   * @param node - The node.
   * @returns The specifier's node, when the node imports a module.
   */
  private static source(node: AstNode): AstNode | undefined {
    if (node.type && IMPORTING_NODES.has(node.type)) {
      return node.source ?? undefined;
    }
    if (
      node.type === 'CallExpression' &&
      node.callee?.type === 'Identifier' &&
      node.callee.name === REQUIRE
    ) {
      return node.arguments?.[0];
    }
    return undefined;
  }

  /**
   * How a specifier is written: with the quote the original had, when it needs no escaping.
   *
   * @param original - The original string literal.
   * @param specifier - The new specifier.
   * @returns The new string literal.
   */
  private static quoted(original: string, specifier: string): string {
    const quote = original.slice(0, 1);
    return (quote === "'" || quote === '"') &&
      !QUOTE_OR_BACKSLASH_PATTERN.test(specifier)
      ? `${quote}${specifier}${quote}`
      : JSON.stringify(specifier);
  }
}
