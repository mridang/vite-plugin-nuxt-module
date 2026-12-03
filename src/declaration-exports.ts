import { parse } from 'vite';

/** An identifier or string literal naming a binding. */
interface Name {
  readonly name?: string;
  readonly value?: string;
}

/** A top-level statement of a declaration, as far as the export scan reads it. */
interface Statement {
  readonly type: string;
  readonly id?: Name | null;
  readonly declarations?: readonly { readonly id?: Name }[];
  readonly declaration?: Statement | null;
  readonly specifiers?: readonly {
    readonly local?: Name;
    readonly exported?: Name;
  }[];
  readonly source?: { readonly value: string } | null;
}

/** One `export { … } from` statement of the types entry. */
export interface ExportGroup {
  readonly names: readonly string[];
  readonly specifier?: string;
}

/** Statement types that declare a type alone, which `export type { … }` lists. */
const TYPE_DECLARATIONS: ReadonlySet<string> = new Set([
  'TSInterfaceDeclaration',
  'TSTypeAliasDeclaration',
]);

/**
 * The exports of a bundled declaration, grouped the way `@nuxt/module-builder`'s types entry
 * re-exports them. Its bundler (rollup-plugin-dts) writes one `export { … } from` statement per
 * package a name is re-exported from, then one `export { … }` of the values (`default` among them)
 * and one `export type { … }` of the types, each sorted by name, and module-builder writes a line
 * per statement. The groups here follow that layout from the names and what declares them, so the
 * types entry comes out the same whatever statements the declaration bundler wrote.
 */
export class DeclarationExports {
  /**
   * @param names - Every name the declaration exports.
   * @param groups - The re-export groups, in order: one per package, the values, the types.
   * @param stars - The specifiers of its `export * from` statements, in order.
   */
  private constructor(
    public readonly names: ReadonlySet<string>,
    public readonly groups: readonly ExportGroup[],
    public readonly stars: readonly string[],
  ) {}

  /**
   * Reads the exports of a declaration.
   *
   * @param declaration - The declaration's text.
   * @returns Its exports.
   */
  public static async read(declaration: string): Promise<DeclarationExports> {
    const { program } = await parse('module.d.ts', declaration, {
      lang: 'ts',
    });
    const body: unknown = program.body;
    const statements: readonly Statement[] = Array.isArray(body) ? body : [];
    const text = (name?: Name | null): string =>
      name?.name ?? name?.value ?? '';
    const declared = (node: Statement): readonly string[] =>
      node.declarations
        ? node.declarations.map((item) => text(item.id))
        : [text(node.id)].filter(Boolean);
    const inner = statements.map((node) => node.declaration ?? node);
    const types = new Set(
      inner.flatMap((node) =>
        TYPE_DECLARATIONS.has(node.type) ? declared(node) : [],
      ),
    );
    const values = new Set(
      inner.flatMap((node) =>
        TYPE_DECLARATIONS.has(node.type) ||
        node.type === 'ImportDeclaration' ||
        node.type.startsWith('Export')
          ? []
          : declared(node),
      ),
    );
    const imported = new Map(
      statements
        .filter((node) => node.type === 'ImportDeclaration' && node.source)
        .flatMap((node) =>
          (node.specifiers ?? []).map(
            (item) => [text(item.local), node.source?.value ?? ''] as const,
          ),
        ),
    );
    const exported = statements.flatMap((node) => [
      ...(node.type === 'ExportNamedDeclaration' && node.declaration
        ? declared(node.declaration).map((name) => ({ name, local: name }))
        : []),
      ...(node.type === 'ExportNamedDeclaration'
        ? (node.specifiers ?? []).map((item) => ({
            name: text(item.exported),
            local: text(item.local),
            ...(node.source ? { specifier: node.source.value } : {}),
          }))
        : []),
      ...(node.type === 'ExportDefaultDeclaration'
        ? [{ name: 'default', local: 'default' }]
        : []),
    ]);
    const packageOf = (item: {
      readonly local: string;
      readonly specifier?: string;
    }): string | undefined => item.specifier ?? imported.get(item.local);
    const packages = [
      ...new Set(exported.flatMap((item) => packageOf(item) ?? [])),
    ];
    const local = exported.filter((item) => !packageOf(item));
    const isValue = (item: { readonly name: string; readonly local: string }) =>
      item.name === 'default' ||
      values.has(item.local) ||
      !types.has(item.local);
    const sorted = (names: readonly string[]): readonly string[] =>
      [...new Set(names)].toSorted((a, b) => Number(a > b) - Number(a < b));
    const groups: readonly ExportGroup[] = [
      ...packages.map((specifier) => ({
        names: sorted(
          exported.flatMap((item) =>
            packageOf(item) === specifier ? [item.name] : [],
          ),
        ),
        specifier,
      })),
      {
        names: sorted(
          local.flatMap((item) => (isValue(item) ? [item.name] : [])),
        ),
      },
      {
        names: sorted(
          local.flatMap((item) => (isValue(item) ? [] : [item.name])),
        ),
      },
    ].filter((group) => group.names.length > 0);
    return new DeclarationExports(
      new Set(exported.map((item) => item.name)),
      groups,
      statements.flatMap((node) =>
        node.type === 'ExportAllDeclaration' && node.source
          ? [node.source.value]
          : [],
      ),
    );
  }
}
