import path from 'node:path';
import { RolldownMagicString } from 'rolldown';

import { PLUGIN_PREFIX } from './defaults.js';
import { posixPath } from './posix-path.js';
import { SpecifierEdits } from './specifier-edits.js';
import type { RenderedChunk } from './runtime-specifiers.js';
import type { PluginContext, RolldownPlugin } from 'rolldown';
import type { Plugin } from 'vite';

/**
 * Prefix of the specifier an import of another entry's module has until its chunk is rendered
 * (`nuxt-module-entry:unplugin`): the entry's output name.
 */
export const ENTRY_SPECIFIER = 'nuxt-module-entry:';

/** A specifier an entry's module can be imported by: relative or absolute, not a package's. */
const PATH_SPECIFIER_PATTERN = /^(\.\.?\/|\/)/u;

/** The extension of a declaration chunk, capturing the module kind it declares (`.d.mts`). */
const DECLARED_EXTENSION_PATTERN = /\.d\.([cm]?)ts$/u;

/** The `renderChunk` hook that renders stand-ins, after every other plugin's. */
const RENDER_ENTRY_IMPORTS = {
  order: 'post' as const,
  handler: async (
    code: string,
    chunk: { readonly fileName: string },
  ): Promise<RenderedChunk | null> =>
    EntryExternals.render(code, chunk.fileName),
};

/**
 * Which entries reach each module of a declaration bundle, recorded as the bundle resolves its
 * imports. A module is keyed by its source: the bundler names the declaration of `module.ts`
 * `module.d.ts` when it imports.
 */
class EntryReach {
  /** The entries that reach each module, by its key. */
  private readonly entries = new Map<string, Set<string>>();

  /** The modules each module imports, by its key. */
  private readonly imports = new Map<string, Set<string>>();

  /**
   * @param entries - The entries of the bundle: each source, by output name.
   */
  public constructor(entries: Readonly<Record<string, string>>) {
    // eslint-disable-next-line functional/no-loop-statements -- each entry reaches its own module
    for (const [name, file] of Object.entries(entries)) {
      this.add(EntryReach.source(path.resolve(file)), [name]);
    }
  }

  /**
   * The source of a module, its key: a declaration's id made the file it declares
   * (`module.d.ts` is `module.ts`).
   *
   * @param id - The module's id.
   * @returns Its source.
   */
  public static source(id: string): string {
    return posixPath(id).replace(DECLARED_EXTENSION_PATTERN, '.$1ts');
  }

  /**
   * Whether an entry reaches a module.
   *
   * @param name - The entry's output name.
   * @param id - The module's id.
   * @returns `true` when the entry reaches it.
   */
  public reaches(name: string, id: string): boolean {
    return this.entries.get(EntryReach.source(id))?.has(name) ?? false;
  }

  /**
   * Records an import: every entry that reaches the importer reaches what it imports.
   *
   * @param importer - The importing module's id.
   * @param imported - The imported module's id.
   */
  public link(importer: string, imported: string): void {
    const from = EntryReach.source(importer);
    const to = EntryReach.source(imported);
    // eslint-disable-next-line functional/immutable-data -- the graph grows as the bundle resolves imports
    this.imports.set(from, new Set([...(this.imports.get(from) ?? []), to]));
    this.add(to, [...(this.entries.get(from) ?? [])]);
  }

  /**
   * Adds entries that reach a module, and so reach everything it imports.
   *
   * @param key - The module's key.
   * @param names - The entries' output names.
   */
  private add(key: string, names: readonly string[]): void {
    const known = this.entries.get(key) ?? new Set<string>();
    const fresh = names.filter((name) => !known.has(name));
    if (fresh.length === 0) {
      return;
    }
    // eslint-disable-next-line functional/immutable-data -- the graph grows as the bundle resolves imports
    this.entries.set(key, new Set([...known, ...fresh]));
    // eslint-disable-next-line functional/no-loop-statements -- the new entries reach what the module imports
    for (const imported of this.imports.get(key) ?? []) {
      this.add(imported, fresh);
    }
  }
}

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
      renderChunk: RENDER_ENTRY_IMPORTS,
    };
  }

  /**
   * The Rolldown plugin of the declaration bundle: a declaration that imports another entry's
   * module imports that entry's declaration file, as the module's JS imports its JS file.
   * Inlined, the other entry's declarations become a namespace, which misses every type the entry
   * re-exports from a file outside the bundle (`export type * from './runtime/types'`). A module
   * the entry itself reaches imports it as before, from the same chunk: never the entry's own file.
   * An inferred `import("./unplugin")` type names the entry the same way: the bundler keeps the
   * specifier of an external import type as the source wrote it.
   *
   * @param entries - The entries of the declaration bundle: each source, by output name.
   * @returns The plugin.
   */
  public static declarationPlugin(
    entries: Readonly<Record<string, string>>,
  ): RolldownPlugin {
    const externals = new EntryExternals(
      Object.fromEntries(
        Object.entries(entries).map(([name, file]) => [
          name,
          posixPath(path.resolve(file)),
        ]),
      ),
    );
    const reach = new EntryReach(entries);
    const standIn = async (
      context: PluginContext,
      id: string,
      importer: string,
    ): Promise<string | undefined> => {
      if (!PATH_SPECIFIER_PATTERN.test(id)) {
        return undefined;
      }
      const resolved = await context.resolve(id, importer, { skipSelf: true });
      if (!resolved || resolved.external) {
        return undefined;
      }
      const specifier = externals.of(EntryReach.source(resolved.id));
      const name = specifier && EntryExternals.nameOf(specifier);
      if (!specifier || !name || reach.reaches(name, importer)) {
        reach.link(importer, resolved.id);
        return undefined;
      }
      return specifier;
    };
    return {
      name: `${PLUGIN_PREFIX}:dts-entry-externals`,
      async resolveId(id, importer) {
        if (id.startsWith(ENTRY_SPECIFIER)) {
          return { id, external: true };
        }
        // eslint-disable-next-line unicorn/no-this-outside-of-class -- a rollup plugin hook receives its plugin context as this
        const specifier = importer && (await standIn(this, id, importer));
        return specifier ? { id: specifier, external: true } : null;
      },
      transform: {
        order: 'pre',
        async handler(code, id) {
          if (
            !DECLARED_EXTENSION_PATTERN.test(id) ||
            !code.includes('import(')
          ) {
            return null;
          }
          const edits = await new SpecifierEdits(code, 'dts').edits(
            // eslint-disable-next-line unicorn/no-this-outside-of-class -- a rollup plugin hook receives its plugin context as this
            async (specifier) => standIn(this, specifier, id),
          );
          if (edits.length === 0) {
            return null;
          }
          const magic = edits.reduce(
            (edited, edit) => edited.overwrite(edit.start, edit.end, edit.text),
            new RolldownMagicString(code),
          );
          return {
            code: magic.toString(),
            map: magic.generateMap({ hires: true }).toString(),
          };
        },
      },
      renderChunk: RENDER_ENTRY_IMPORTS,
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
    const declared = DECLARED_EXTENSION_PATTERN.exec(fileName);
    const extension = declared
      ? `.${declared[1]}js`
      : path.posix.extname(fileName);
    const lang = declared ? 'dts' : 'js';
    const edits = await new SpecifierEdits(code, lang).edits((specifier) => {
      const name = EntryExternals.nameOf(specifier);
      if (name === undefined) {
        return specifier;
      }
      const target = path.posix.relative(
        path.posix.dirname(fileName),
        `${name}${extension}`,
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
