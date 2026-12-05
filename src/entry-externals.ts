import path from 'node:path';
import { RolldownMagicString } from 'rolldown';

import { PLUGIN_PREFIX } from './defaults.js';
import { posixPath } from './posix-path.js';
import { SpecifierEdits } from './specifier-edits.js';
import type { RenderedChunk } from './runtime-specifiers.js';
import type { Plugin } from 'vite';

/**
 * Prefix of the specifier an import of another entry's module has until its chunk is rendered
 * (`nuxt-module-entry:unplugin`): the entry's output name.
 */
export const ENTRY_SPECIFIER = 'nuxt-module-entry:';

/** A specifier an entry's module can be imported by: relative or absolute, not a package's. */
const PATH_SPECIFIER_PATTERN = /^(\.\.?\/|\/)/u;

/**
 * Keeps each entry's module in its own entry file, as Rollup (and so `@nuxt/module-builder`)
 * does: code that imports an entry's module imports that entry's file. Rolldown instead moves an
 * entry's module that another entry imports into a shared chunk, with the entry file re-exporting
 * it, so the module's `import.meta.url` names `shared/` and `new URL('./runtime', import.meta.url)`
 * misses the runtime. An import of an entry's module is a stand-in until each chunk is rendered,
 * then the path from that chunk to the entry's file in the chunk's own format.
 */
export class EntryExternals {
  /**
   * @param entries - Each entry's absolute file, by output name, spelled like Vite's module ids.
   */
  public constructor(
    private readonly entries: Readonly<Record<string, string>>,
  ) {}

  /**
   * The Vite plugin of the module bundle. The entries are read when a module is resolved: the
   * build's options are known only once Vite has resolved its config.
   *
   * @param entries - Reads each entry's absolute file, by output name.
   * @returns The plugin.
   */
  public static vitePlugin(
    entries: () => Readonly<Record<string, string>>,
  ): Plugin {
    return {
      name: `${PLUGIN_PREFIX}:entry-externals`,
      apply: 'build',
      enforce: 'pre',
      async resolveId(id, importer, options) {
        if (id.startsWith(ENTRY_SPECIFIER)) {
          return { id, external: true };
        }
        if (!importer || !PATH_SPECIFIER_PATTERN.test(id)) {
          return null;
        }
        // eslint-disable-next-line unicorn/no-this-outside-of-class -- a rollup plugin hook receives its plugin context as this
        const resolved = await this.resolve(id, importer, {
          ...options,
          skipSelf: true,
        });
        if (!resolved || resolved.external) {
          return null;
        }
        const specifier = new EntryExternals(entries()).of(resolved.id);
        return specifier ? { id: specifier, external: true } : null;
      },
      renderChunk: {
        order: 'post',
        handler: async (code, chunk) =>
          EntryExternals.render(code, chunk.fileName),
      },
    };
  }

  /**
   * `code`, a chunk written to `fileName` (relative to the output directory), with every stand-in
   * made the path of its entry's file relative to the chunk, with the chunk's extension
   * (`./unplugin.mjs` from `vite.mjs`, `../unplugin.cjs` from `shared/x.cjs`), edited with a
   * source map.
   *
   * @param code - The chunk's code.
   * @param fileName - Where the chunk is written.
   * @returns The rendered chunk, or `null` when it has no stand-ins.
   */
  public static async render(
    code: string,
    fileName: string,
  ): Promise<RenderedChunk | null> {
    if (!code.includes(ENTRY_SPECIFIER)) {
      return null;
    }
    const edits = await new SpecifierEdits(code, 'js').edits((specifier) => {
      const name = EntryExternals.nameOf(specifier);
      if (name === undefined) {
        return specifier;
      }
      const target = path.posix.relative(
        path.posix.dirname(fileName),
        `${name}${path.posix.extname(fileName)}`,
      );
      return target.startsWith('.') ? target : `./${target}`;
    });
    const magic = edits.reduce(
      (edited, edit) => edited.overwrite(edit.start, edit.end, edit.text),
      new RolldownMagicString(code),
    );
    return {
      code: magic.toString(),
      map: magic.generateMap({ hires: true }).toString(),
    };
  }

  /**
   * The entry a stand-in names.
   *
   * @param specifier - An import's specifier.
   * @returns The entry's output name, when the specifier is a stand-in.
   */
  public static nameOf(specifier: string): string | undefined {
    return specifier.startsWith(ENTRY_SPECIFIER)
      ? specifier.slice(ENTRY_SPECIFIER.length)
      : undefined;
  }

  /**
   * The stand-in of a module, when it is an entry's.
   *
   * @param id - The module's resolved id.
   * @returns Its stand-in, or `undefined` when no entry is that module.
   */
  public of(id: string): string | undefined {
    const file = posixPath(id);
    const name = Object.keys(this.entries).find(
      (entry) => this.entries[entry] === file,
    );
    return name === undefined ? undefined : `${ENTRY_SPECIFIER}${name}`;
  }
}
