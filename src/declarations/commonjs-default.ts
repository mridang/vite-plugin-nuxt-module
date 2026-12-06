import { RolldownMagicString } from 'rolldown';
import { parseAst } from 'rolldown/parseAst';

import { PLUGIN_PREFIX } from '../defaults.js';
import type { RolldownPlugin } from 'rolldown';

/** A top-level statement of a parsed declaration chunk. */
type Statement = ReturnType<typeof parseAst>['body'][number];

/** A type declaration: an interface or a type alias. */
type TypeDeclaration = Extract<
  Statement,
  { type: 'TSInterfaceDeclaration' | 'TSTypeAliasDeclaration' }
>;

/** One export of a declaration chunk: its default value, a type, or anything else. */
type Exported =
  | { readonly kind: 'default'; readonly local: string }
  | { readonly kind: 'type'; readonly specifier: string }
  | { readonly kind: 'other' };

/** A rewritten chunk and its source map. */
interface Rewritten {
  readonly code: string;
  readonly map: string;
}

/**
 * Declares the default export of a CommonJS entry the way its CommonJS build exports it. An entry
 * whose only value export is its default is `module.exports` in its `.cjs`, even when it also
 * exports types, so its `.d.cts` declares the default as `export =`. rolldown-plugin-dts does so
 * only for an entry with no other exports at all; next to type exports it keeps `export default`,
 * which types `require()` as `{ default }`. `@nuxt/module-builder` writes `export =` beside
 * `export type`, which TypeScript rejects (TS2309), so the types move onto a namespace merged with
 * the default instead, where `import type { Name }` still finds them. A type the chunk imports
 * cannot go there: TypeScript takes a namespace that re-exports an import for a value, which then
 * redeclares the default (TS2451), and an alias would drop the type's parameters. Such an entry
 * keeps `export default` beside its type exports, as `@nuxt/module-builder` writes it.
 */
export class CommonjsDefault {
  /**
   * `code` (a rendered `.d.cts` entry chunk) with a default export that is its only value export
   * declared as `export =`, and its type exports declared on a namespace merged with it.
   *
   * @param code - The chunk's code.
   * @returns The rewritten chunk, or `null` when it exports a value besides its default, exports
   * an imported binding or re-exports from another module, exports no default value or no type,
   * or is `export =` already.
   */
  public static rewrite(code: string): Rewritten | null {
    const { body } = parseAst(code, { lang: 'dts', sourceType: 'module' });
    const nameOf = (node: { name?: string; value?: unknown }): string =>
      node.name ?? String(node.value);
    const isType = (node: Statement | null): node is TypeDeclaration =>
      node?.type === 'TSInterfaceDeclaration' ||
      node?.type === 'TSTypeAliasDeclaration';
    const imports = new Set(
      body.flatMap((node) =>
        node.type === 'ImportDeclaration'
          ? node.specifiers.map((specifier) => specifier.local.name)
          : [],
      ),
    );
    const types = new Set(
      body.flatMap((node) => {
        const declared =
          node.type === 'ExportNamedDeclaration' ? node.declaration : node;
        return isType(declared) ? [declared.id.name] : [];
      }),
    );
    const exported = body.flatMap((node): Exported[] => {
      if (node.type === 'ExportDefaultDeclaration') {
        return [
          node.declaration.type === 'Identifier'
            ? { kind: 'default', local: node.declaration.name }
            : { kind: 'other' },
        ];
      }
      if (node.type !== 'ExportNamedDeclaration') {
        return node.type.startsWith('Export') ||
          node.type.startsWith('TSExport')
          ? [{ kind: 'other' }]
          : [];
      }
      if (node.source || (node.declaration && !isType(node.declaration))) {
        return [{ kind: 'other' }];
      }
      if (isType(node.declaration)) {
        return [{ kind: 'type', specifier: node.declaration.id.name }];
      }
      return node.specifiers.map((specifier): Exported => {
        const local = nameOf(specifier.local);
        const name = nameOf(specifier.exported);
        const typeOnly =
          node.exportKind === 'type' || specifier.exportKind === 'type';
        if (name === 'default') {
          return typeOnly ? { kind: 'other' } : { kind: 'default', local };
        }
        return !imports.has(local) && (typeOnly || types.has(local))
          ? {
              kind: 'type',
              specifier: local === name ? local : `${local} as ${name}`,
            }
          : { kind: 'other' };
      });
    });
    const defaults = exported.flatMap((entry) =>
      entry.kind === 'default' ? [entry.local] : [],
    );
    const named = exported.flatMap((entry) =>
      entry.kind === 'type' ? [entry.specifier] : [],
    );
    const local = defaults.length === 1 ? defaults.at(0) : undefined;
    const unsupported =
      named.length === 0 || exported.some((entry) => entry.kind === 'other');
    if (local === undefined || unsupported || imports.has(local)) {
      return null;
    }
    const rewritten = body
      .reduce((magic, node) => {
        if (node.type === 'ExportDefaultDeclaration') {
          return magic.remove(node.start, node.end);
        }
        if (node.type !== 'ExportNamedDeclaration') {
          return magic;
        }
        return magic.remove(node.start, node.declaration?.start ?? node.end);
      }, new RolldownMagicString(code))
      .append(
        `\ndeclare namespace ${local} {\n  export type { ${named.join(', ')} };\n}\nexport = ${local};\n`,
      );
    return {
      code: rewritten.toString(),
      map: rewritten.generateMap({ hires: true }).toString(),
    };
  }

  /**
   * The Rolldown plugin that rewrites each entry chunk of the CommonJS declaration bundle.
   *
   * @returns The plugin.
   */
  public static plugin(): RolldownPlugin {
    return {
      name: `${PLUGIN_PREFIX}:dts-commonjs-default`,
      renderChunk: {
        order: 'post',
        handler: (code, chunk) =>
          chunk.isEntry ? CommonjsDefault.rewrite(code) : null,
      },
    };
  }
}
