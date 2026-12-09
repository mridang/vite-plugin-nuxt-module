import { RolldownMagicString } from 'rolldown';
import { parseAst } from 'rolldown/parseAst';

import { PLUGIN_PREFIX } from '../defaults.js';
import type { RolldownPlugin } from 'rolldown';

const DECLARATION_FILE_PATTERN = /\.d\.[cm]?ts$/u;
const SCRIPT_FILE_PATTERN = /\.[cm]?tsx?$/u;

/** How a module re-exports packages wholesale: `export type * from "x"` (type) or `export * from "x"` (value). */
export interface StarReExports {
  readonly typeOnly: readonly string[];
  readonly value: readonly string[];
}

/** A rendered chunk and its source map. */
interface Finished {
  readonly code: string;
  readonly map: string;
}

/**
 * Finishes the declaration chunks rolldown-plugin-dts renders. It flattens a type-only star
 * re-export of a package below the entry into a value one, so the published types would claim
 * the package's runtime values as the entry's own: each such package that no module re-exports as
 * values gets its `type` back here. And a chunk with no module syntax gets `export {}`, as `tsc`
 * writes it, or every declaration in it would be global.
 */
export class DeclarationFinisher {
  /** The packages some module re-exports wholesale as types only. */
  #typeOnly: ReadonlySet<string> = new Set<string>();

  /** The packages some module re-exports wholesale as values. */
  #value: ReadonlySet<string> = new Set<string>();

  /**
   * The bare (package) specifiers `code` re-exports wholesale (`export * from "pkg"`), by kind.
   *
   * @param code - A module's code.
   * @param id - Its id, which decides the language it is parsed as.
   * @returns The specifiers, by kind; none when it does not parse.
   */
  public static starReExports(code: string, id: string): StarReExports {
    const tsx = id.endsWith('.tsx') ? 'tsx' : 'ts';
    const lang = DECLARATION_FILE_PATTERN.test(id) ? 'dts' : tsx;
    try {
      const stars = parseAst(
        code,
        { lang, sourceType: 'module' },
        id,
      ).body.flatMap((node) => {
        if (node.type !== 'ExportAllDeclaration' || node.exported) {
          return [];
        }
        const source = node.source.value;
        return source.startsWith('.') || source.startsWith('/')
          ? []
          : [{ source, isType: node.exportKind === 'type' }];
      });
      return {
        typeOnly: stars
          .filter((star) => star.isType)
          .map((star) => star.source),
        value: stars.filter((star) => !star.isType).map((star) => star.source),
      };
    } catch {
      return { typeOnly: [], value: [] };
    }
  }

  /**
   * `code` (a rendered declaration chunk) with `type` given back to each `export * from "<pkg>"`
   * of `typeOnly`, and `export {}` added when it has no module syntax at all.
   *
   * @param code - The chunk's code.
   * @param typeOnly - The packages re-exported as types only.
   * @returns The finished chunk, or `null` when nothing changes.
   */
  public static finish(
    code: string,
    typeOnly: ReadonlySet<string>,
  ): Finished | null {
    const { body } = parseAst(code, { lang: 'dts', sourceType: 'module' });
    const valueStars = body.flatMap((node) =>
      node.type === 'ExportAllDeclaration' &&
      !node.exported &&
      node.exportKind !== 'type'
        ? [node]
        : [],
    );
    const magic = valueStars
      .filter((node) => typeOnly.has(node.source.value))
      .reduce(
        (edited, node) =>
          edited.appendLeft(node.start + 'export'.length, ' type'),
        new RolldownMagicString(code),
      );
    const moduleSyntax = body.some(
      (node) =>
        node.type.startsWith('Export') || node.type === 'ImportDeclaration',
    );
    const finished = moduleSyntax ? magic : magic.append('\nexport {};\n');
    if (!finished.hasChanged()) {
      return null;
    }
    return {
      code: finished.toString(),
      map: finished.generateMap({ hires: true }).toString(),
    };
  }

  /**
   * The Rolldown plugin that records each module's star re-exports and finishes every chunk.
   *
   * @returns The plugin.
   */
  public plugin(): RolldownPlugin {
    return {
      name: `${PLUGIN_PREFIX}:dts-finish`,
      buildStart: () => {
        this.#typeOnly = new Set<string>();
        this.#value = new Set<string>();
      },
      transform: {
        order: 'pre',
        filter: { id: SCRIPT_FILE_PATTERN },
        handler: (code, id) => {
          const found = DeclarationFinisher.starReExports(code, id);
          this.#typeOnly = new Set([...this.#typeOnly, ...found.typeOnly]);
          this.#value = new Set([...this.#value, ...found.value]);
          return null;
        },
      },
      renderChunk: {
        order: 'post',
        handler: (code, chunk) =>
          DECLARATION_FILE_PATTERN.test(chunk.fileName)
            ? DeclarationFinisher.finish(
                code,
                new Set(
                  [...this.#typeOnly].filter(
                    (source) => !this.#value.has(source),
                  ),
                ),
              )
            : null,
      },
    };
  }
}
