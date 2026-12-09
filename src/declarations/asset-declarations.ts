import path from 'node:path';

import { PLUGIN_PREFIX } from '../defaults.js';
import { DECLARATION_RE } from '../source-files.js';
import type { RolldownPlugin } from 'rolldown';

const QUERY_SUFFIX_PATTERN = /\?.*/su;

/** CSS module imports (`./x.module.css`): Vite turns them into an object of class names. */
export const CSS_MODULE_IMPORT =
  /\.module\.(css|scss|sass|less|styl|stylus|pcss|postcss|sss)$/u;

/** Imports with no types of their own (`./x.css?inline`, `./x.liquid`, `./x.svg?react`, `./x.module.scss`). */
export const ASSET_IMPORT = new RegExp(
  [
    String.raw`\?[a-z]+$`,
    String.raw`\.(css|liquid|svg|png|jpe?g|gif|webp|woff2?)$`,
    CSS_MODULE_IMPORT.source,
  ].join('|'),
  'u',
);

/**
 * Asset imports whose value is a string: an `?inline` / `?raw` / `?url` import, or a plain file
 * import, which Vite turns into the file's URL (a raw-text plugin, like a `.liquid` loader, into
 * its text). Any other query (`?react`, `?worker`) stays an import: only the source's ambient
 * `declare module` knows what it is. A CSS module is not one.
 */
export const STRING_ASSET_IMPORT =
  /\?(?:inline|raw|url)$|(?<!\.module)\.(css|liquid|svg|png|jpe?g|gif|webp|woff2?)$/u;

/** The declaration module that stands in for an asset, by the suffix of its id. */
const DECLARATION_SUFFIXES: ReadonlyMap<string, string> = new Map([
  ['.asset.d.ts', 'declare const asset: string;\nexport default asset;\n'],
  [
    '.classes.d.ts',
    'declare const classes: { readonly [key: string]: string };\nexport default classes;\n',
  ],
]);

/**
 * Asset imports in the declaration bundle. A string-valued one, or a CSS module, resolves to a
 * declaration module of its own, so the published types say what the import's value is instead of
 * importing a file the package does not ship; any other stays an import. The stand-in's source map
 * points at the asset itself, so no declaration map names a file that exists nowhere. An asset
 * that a source module imports stays an import: the bundle writes only the declarations.
 */
export class AssetDeclarations {
  /**
   * The suffix of the declaration module that stands in for an asset import.
   *
   * @param id - The import.
   * @returns The suffix, or `undefined` for an asset that stays an import.
   */
  public static suffixOf(id: string): string | undefined {
    if (STRING_ASSET_IMPORT.test(id)) {
      return '.asset.d.ts';
    }
    return CSS_MODULE_IMPORT.test(id) ? '.classes.d.ts' : undefined;
  }

  /**
   * The Rolldown plugin of the declaration bundle.
   *
   * @returns The plugin.
   */
  public static plugin(): RolldownPlugin {
    return {
      name: `${PLUGIN_PREFIX}:dts-assets`,
      resolveId(id: string, importer?: string) {
        if (!ASSET_IMPORT.test(id)) {
          return null;
        }
        const suffix = AssetDeclarations.suffixOf(id);
        if (!suffix || !importer || !DECLARATION_RE.test(importer)) {
          return { id, external: true };
        }
        return {
          id: `${path.resolve(path.dirname(importer), id.replace(QUERY_SUFFIX_PATTERN, ''))}${suffix}`,
        };
      },
      load(id: string) {
        const suffix = [...DECLARATION_SUFFIXES.keys()].find((candidate) =>
          id.endsWith(candidate),
        );
        const code =
          suffix === undefined ? undefined : DECLARATION_SUFFIXES.get(suffix);
        if (suffix === undefined || code === undefined) {
          return null;
        }
        return {
          code,
          map: {
            version: 3,
            file: id,
            sources: [id.slice(0, -suffix.length)],
            names: [],
            mappings: 'AAAA;AAAA',
          },
        };
      },
    };
  }
}
