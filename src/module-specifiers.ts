import { parseSync } from 'rolldown/utils';

import { isRecord } from './is-record.js';
import { RELATIVE_PATTERN } from './module-code.js';
import type { ESTree } from 'rolldown/utils';

/** A declaration file of a script or of a single-file component. */
const ANY_DECLARATION_PATTERN = /\.d\.(?:[^/]+\.)?[cm]?ts$/u;
/** Code that may hold an `import()` call or an `import("…")` type. */
const DYNAMIC_IMPORT_PATTERN = /\bimport\s*(?:\(|\/[*/])/u;
/** A `<script>` block of a single-file component, its opening tag and its content. */
const VUE_SCRIPT_PATTERN =
  /(<script\b(?:[^>"']|"[^"]*"|'[^']*')*>)([\s\S]*?)<\/script\b[^>]*>/giu;
/** The `lang` attribute of a `<script>` tag. */
const VUE_LANG_PATTERN = /\blang\s*=\s*["']?(\w+)/u;
/** The name of a package, scoped or not, at the start of a bare specifier. */
const PACKAGE_NAME_PATTERN = /^(?:@[\w.-]+\/)?[\w.-]+/u;
/** A specifier that names a path or an alias rather than a package. */
const NOT_A_PACKAGE_PATTERN = /^(?:[#./]|[~@]\/)/u;
/** The language oxc parses each extension as, as TypeScript reads it: JSX is allowed in JavaScript. */
const LANGS: ReadonlyMap<string, 'ts' | 'tsx' | 'jsx'> = new Map([
  ['ts', 'ts'],
  ['mts', 'ts'],
  ['cts', 'ts'],
  ['tsx', 'tsx'],
  ['jsx', 'jsx'],
  ['js', 'jsx'],
  ['mjs', 'jsx'],
  ['cjs', 'jsx'],
]);

/** A string-literal module specifier and where it is in the code, its quotes included. */
export interface SpecifierReference {
  readonly specifier: string;
  readonly start: number;
  readonly end: number;
  readonly typeOnly: boolean;
}

/** A node of a syntax tree, with its ancestors, the nearest first. */
export interface LocatedNode {
  readonly node: ESTree.Node;
  readonly ancestors: readonly ESTree.Node[];
}

/**
 * The module specifiers of a script, read with oxc the way `@nuxt/module-builder` 2 reads them:
 * static imports, re-exports (type-only ones included), `import()` calls and `import("…")` types.
 */
export class ModuleSpecifiers {
  /**
   * `code` parsed as the language the extension of `filename` implies: JSX is allowed in
   * JavaScript, and any other extension is TypeScript.
   *
   * @param code - The code.
   * @param filename - Its file name.
   * @returns The program.
   */
  public static parse(code: string, filename: string): ESTree.Program {
    const extension = filename.slice(filename.lastIndexOf('.') + 1);
    const lang = ANY_DECLARATION_PATTERN.test(filename)
      ? 'dts'
      : (LANGS.get(extension) ?? 'ts');
    // eslint-disable-next-line n/no-sync -- callers read the tree synchronously; oxc's async parse only moves the Rust half off the thread
    return parseSync(filename, code, { lang, sourceType: 'module' }).program;
  }

  /**
   * Calls `visit` on `node` and on each node below it, depth first, with its parent. Returning
   * `false` skips the nodes below.
   *
   * @param node - The root node.
   * @param visit - The visitor.
   * @param parent - The parent of `node`.
   * @returns Nothing.
   */
  public static walk(
    node: ESTree.Node,
    visit: (node: ESTree.Node, parent?: ESTree.Node) => boolean | void,
    parent?: ESTree.Node,
  ): void {
    if (visit(node, parent) === false) {
      return;
    }
    // eslint-disable-next-line functional/no-loop-statements -- a depth-first visit calls the visitor on each node in source order
    for (const child of ModuleSpecifiers.children(node)) {
      ModuleSpecifiers.walk(child, visit, node);
    }
  }

  /**
   * Whether `predicate` holds for `node` or any node below it.
   *
   * @param node - The root node.
   * @param predicate - The test.
   * @returns Whether a node passes it.
   */
  public static contains(
    node: ESTree.Node,
    predicate: (node: ESTree.Node) => boolean,
  ): boolean {
    return (
      predicate(node) ||
      ModuleSpecifiers.children(node).some((child) =>
        ModuleSpecifiers.contains(child, predicate),
      )
    );
  }

  /**
   * Every module specifier of `code`, a script or single-file component named `filename`.
   *
   * @param code - The code.
   * @param filename - Its file name.
   * @returns The specifiers, in the order they appear.
   */
  public static of(
    code: string,
    filename = 'module.ts',
  ): readonly SpecifierReference[] {
    if (!filename.endsWith('.vue')) {
      return ModuleSpecifiers.script(code, filename, 0);
    }
    return [...code.matchAll(VUE_SCRIPT_PATTERN)].flatMap((match) => {
      const [, tag, content] = match;
      const lang = VUE_LANG_PATTERN.exec(tag)?.[1] ?? 'js';
      return ModuleSpecifiers.script(
        content,
        `${filename}.${lang}`,
        match.index + tag.length,
      );
    });
  }

  /**
   * `code` with each specifier replaced by what `replace` returns for it, when that differs.
   *
   * @param code - The code.
   * @param replace - The replacement of a specifier, or `undefined` to keep it.
   * @param filename - Its file name.
   * @returns The rewritten code.
   */
  public static rewrite(
    code: string,
    replace: (specifier: string) => string | undefined,
    filename?: string,
  ): string {
    const { result, cursor } = ModuleSpecifiers.of(code, filename).reduce(
      (state, { specifier, start, end }) => {
        const replacement = replace(specifier);
        if (replacement === undefined || replacement === specifier) {
          return state;
        }
        const escaped = replacement.replaceAll(
          /[\\'"`]|\$\{/gu,
          (match) => `\\${match}`,
        );
        return {
          result: `${state.result}${code.slice(state.cursor, start)}${code.charAt(start)}${escaped}${code.charAt(end - 1)}`,
          cursor: end,
        };
      },
      { result: '', cursor: 0 },
    );
    return result + code.slice(cursor);
  }

  /**
   * The package a bare specifier names.
   *
   * @param specifier - The specifier.
   * @returns The package name, or `undefined` for a path, an alias or a specifier with a protocol.
   */
  public static packageName(specifier: string): string | undefined {
    return NOT_A_PACKAGE_PATTERN.test(specifier) || specifier.includes(':')
      ? undefined
      : PACKAGE_NAME_PATTERN.exec(specifier)?.[0];
  }

  /**
   * Whether `specifier` is relative.
   *
   * @param specifier - The specifier.
   * @returns Whether it is relative.
   */
  public static isRelative(specifier: string): boolean {
    return RELATIVE_PATTERN.test(specifier);
  }

  /**
   * The specifiers of one script.
   *
   * @param code - The script.
   * @param filename - Its file name.
   * @param offset - Where it starts in the file.
   * @returns The specifiers, in order.
   */
  private static script(
    code: string,
    filename: string,
    offset: number,
  ): SpecifierReference[] {
    const program = ModuleSpecifiers.parse(code, filename);
    const reference = (
      node: unknown,
      typeOnly: boolean,
    ): SpecifierReference[] => {
      const specifier = ModuleSpecifiers.literalText(node);
      return specifier !== undefined && ModuleSpecifiers.isNode(node)
        ? [
            {
              specifier,
              start: offset + node.start,
              end: offset + node.end,
              typeOnly,
            },
          ]
        : [];
    };
    const statements = (nodes: readonly ESTree.Node[]): SpecifierReference[] =>
      nodes.flatMap((node) => {
        const statement =
          node.type === 'ExportNamedDeclaration' && node.declaration
            ? node.declaration
            : node;
        if (statement.type === 'ImportDeclaration') {
          return reference(statement.source, statement.importKind === 'type');
        }
        if (
          (statement.type === 'ExportNamedDeclaration' ||
            statement.type === 'ExportAllDeclaration') &&
          statement.source
        ) {
          return reference(statement.source, statement.exportKind === 'type');
        }
        if (
          statement.type === 'TSImportEqualsDeclaration' &&
          statement.moduleReference.type === 'TSExternalModuleReference'
        ) {
          return reference(
            statement.moduleReference.expression,
            statement.importKind === 'type',
          );
        }
        return statement.type === 'TSModuleDeclaration' &&
          statement.id.type !== 'TSQualifiedName' &&
          statement.body?.type === 'TSModuleBlock'
          ? statements(statement.body.body)
          : [];
      });
    const dynamic = DYNAMIC_IMPORT_PATTERN.test(code)
      ? ModuleSpecifiers.descendants(program).flatMap((node) => {
          if (node.type === 'ImportExpression') {
            return reference(node.source, false);
          }
          return node.type === 'TSImportType'
            ? reference(node.source, true)
            : [];
        })
      : [];
    return [...statements(program.body), ...dynamic].toSorted(
      (a, b) => a.start - b.start,
    );
  }

  /**
   * `node` and every node below it, depth first, each with its ancestors, the nearest first.
   *
   * @param node - The root node.
   * @param ancestors - The ancestors of `node`, the nearest first.
   * @returns The nodes, in source order.
   */
  public static located(
    node: ESTree.Node,
    ancestors: readonly ESTree.Node[] = [],
  ): LocatedNode[] {
    return [
      { node, ancestors },
      ...ModuleSpecifiers.children(node).flatMap((child) =>
        ModuleSpecifiers.located(child, [node, ...ancestors]),
      ),
    ];
  }

  /**
   * `node` and every node below it, depth first.
   *
   * @param node - The root node.
   * @returns The nodes, in source order.
   */
  private static descendants(node: ESTree.Node): ESTree.Node[] {
    return [
      node,
      ...ModuleSpecifiers.children(node).flatMap((child) =>
        ModuleSpecifiers.descendants(child),
      ),
    ];
  }

  /**
   * The nodes directly below `node`.
   *
   * @param node - The node.
   * @returns Its child nodes, in order.
   */
  private static children(node: ESTree.Node): ESTree.Node[] {
    return Object.values(node).flatMap((value: unknown) => {
      const values: readonly unknown[] = Array.isArray(value) ? value : [value];
      return values.filter((child): child is ESTree.Node =>
        ModuleSpecifiers.isNode(child),
      );
    });
  }

  /**
   * The text of a string literal, or of a template literal without substitutions.
   *
   * @param node - The node.
   * @returns Its text.
   */
  private static literalText(node: unknown): string | undefined {
    if (!ModuleSpecifiers.isNode(node)) {
      return undefined;
    }
    if (node.type === 'Literal' && typeof node.value === 'string') {
      return node.value;
    }
    if (node.type === 'TemplateLiteral' && node.expressions.length === 0) {
      return node.quasis[0]?.value.cooked ?? undefined;
    }
    return undefined;
  }

  /**
   * Whether `value` is an AST node.
   *
   * @param value - The value.
   * @returns Whether it has a node type.
   */
  private static isNode(value: unknown): value is ESTree.Node {
    return isRecord(value) && typeof value.type === 'string';
  }
}
