import { PLUGIN_PREFIX } from './defaults.js';
import { EntryExternals } from './entry-externals.js';
import type { OutputBundle } from 'rolldown';
import type { Plugin } from 'vite';

/**
 * Keeps the CommonJS output to the entries the package's exports require, and the chunks they
 * import. Vite writes every entry in every output format, so without this a CommonJS build would
 * ship an entry no `require` condition names, which `@nuxt/module-builder` does not write.
 */
export class CommonjsPrune {
  /**
   * @param names - The entries that stay, read once Vite has resolved the options.
   */
  public constructor(private readonly names: () => readonly string[]) {}

  /**
   * The Vite plugin that drops the CommonJS files the bundle does not reach from those entries.
   *
   * @returns The plugin.
   */
  public plugin(): Plugin {
    const names = this.names;
    return {
      name: `${PLUGIN_PREFIX}:commonjs-prune`,
      apply: 'build',
      generateBundle(options, bundle: OutputBundle) {
        if (options.format !== 'cjs') {
          return;
        }
        const wanted = names();
        const entryFiles = new Map(
          Object.values(bundle).flatMap((file) =>
            file.type === 'chunk' && file.isEntry
              ? [[file.name, file.fileName] as const]
              : [],
          ),
        );
        const fileOf = (name: string): string | undefined => {
          const entry = EntryExternals.nameOf(name);
          return entry === undefined ? name : entryFiles.get(entry);
        };
        const reach = (
          fileNames: readonly string[],
          kept: ReadonlySet<string>,
        ): ReadonlySet<string> => {
          const fresh = fileNames.filter((fileName) => !kept.has(fileName));
          if (fresh.length === 0) {
            return kept;
          }
          return reach(
            fresh.flatMap((fileName) => {
              const file = bundle[fileName];
              return file.type === 'chunk'
                ? [...file.imports, ...file.dynamicImports].flatMap((name) => {
                    const imported = fileOf(name);
                    return imported !== undefined &&
                      Object.hasOwn(bundle, imported)
                      ? [imported]
                      : [];
                  })
                : [];
            }),
            new Set([...kept, ...fresh]),
          );
        };
        const kept = reach(
          Object.values(bundle).flatMap((file) =>
            file.type === 'chunk' && file.isEntry && wanted.includes(file.name)
              ? [file.fileName]
              : [],
          ),
          new Set(),
        );
        const unused = Object.keys(bundle).filter(
          (fileName) => !kept.has(fileName),
        );
        // eslint-disable-next-line functional/no-loop-statements -- Vite drops a file from the bundle by deleting its key
        for (const fileName of unused) {
          Reflect.deleteProperty(bundle, fileName);
        }
      },
    };
  }
}
