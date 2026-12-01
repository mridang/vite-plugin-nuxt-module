import path from 'node:path';

import { PLUGIN_PREFIX } from './defaults.js';
import { RUNTIME_SPECIFIER, RuntimeSpecifiers } from './runtime-specifiers.js';
import type { RenderedChunk } from './runtime-specifiers.js';
import type { RolldownPlugin } from 'rolldown';
import type { Plugin } from 'vite';

const RELATIVE_SPECIFIER_PATTERN = /^\.\.?\//u;
const RELATIVE_OR_ROOT_SPECIFIER_PATTERN = /^\.\.?(\/|$)/u;
const DECLARATION_FILE_PATTERN = /\.d\.[cm]?ts$/u;

/** A resolved external, as a resolve hook returns it. */
interface External {
  readonly id: string;
  readonly external: true;
}

/** The `renderChunk` hook that renders stand-ins, after every other plugin's. */
const RENDER_RUNTIME_IMPORTS = {
  order: 'post' as const,
  handler: async (
    code: string,
    chunk: { readonly fileName: string },
  ): Promise<RenderedChunk | null> =>
    RuntimeSpecifiers.render(code, chunk.fileName),
};

/**
 * Keeps the bundled entries' imports of runtime files imports of the files built per file, in the
 * module's JS and in its declarations, whether the source wrote `./runtime/x` or `./runtime/x.js`
 * and whether the import is written or inferred: never a copy (see {@link RuntimeSpecifiers}).
 */
export class RuntimeExternals {
  /**
   * The Vite plugin of the module bundle. The runtime directory is read when a module is
   * resolved: the build's options are known only once Vite has resolved its config.
   *
   * @param runtimeDir - Reads the absolute runtime directory, if the module has one.
   * @returns The plugin.
   */
  public static vitePlugin(runtimeDir: () => string | undefined): Plugin {
    return {
      name: `${PLUGIN_PREFIX}:runtime-externals`,
      apply: 'build',
      enforce: 'pre',
      async resolveId(id, importer, options) {
        const dir = runtimeDir();
        if (!dir) {
          return null;
        }
        if (id.startsWith(RUNTIME_SPECIFIER)) {
          return { id, external: true };
        }
        if (
          !importer ||
          (!RELATIVE_SPECIFIER_PATTERN.test(id) && !id.startsWith(dir))
        ) {
          return null;
        }
        // eslint-disable-next-line unicorn/no-this-outside-of-class -- a rollup plugin hook receives its plugin context as this
        const resolved = await this.resolve(id, importer, {
          ...options,
          skipSelf: true,
        });
        if (
          !resolved ||
          resolved.external ||
          !resolved.id.startsWith(dir + path.sep)
        ) {
          return null;
        }
        return {
          id: new RuntimeSpecifiers(dir).of(resolved.id),
          external: true,
        };
      },
      renderChunk: RENDER_RUNTIME_IMPORTS,
    };
  }

  /**
   * The Rolldown plugin of the declaration bundle: types of any package (declared or not) are
   * imported, never inlined, like rollup-plugin-dts' default, and runtime files are stand-ins.
   *
   * @param runtimeDir - The absolute runtime directory.
   * @returns The plugin.
   */
  public static declarationPlugin(runtimeDir: string): RolldownPlugin & {
    resolveId: (id: string, importer?: string) => Promise<External | null>;
  } {
    const specifiers = new RuntimeSpecifiers(runtimeDir);
    return {
      name: `${PLUGIN_PREFIX}:dts-runtime-externals`,
      async resolveId(id: string, importer?: string): Promise<External | null> {
        const isBare =
          !RELATIVE_OR_ROOT_SPECIFIER_PATTERN.test(id) &&
          !id.startsWith('/') &&
          !id.startsWith('\0');
        if (id.startsWith(RUNTIME_SPECIFIER) || (importer && isBare)) {
          return { id, external: true };
        }
        const file = importer && (await specifiers.source(id, importer));
        return file ? { id: specifiers.of(file), external: true } : null;
      },
      transform: {
        order: 'pre',
        async handler(code: string, id: string) {
          if (!DECLARATION_FILE_PATTERN.test(id) || !code.includes('import(')) {
            return null;
          }
          const next = await specifiers.importTypes(code, id);
          return next === code ? null : { code: next };
        },
      },
      renderChunk: RENDER_RUNTIME_IMPORTS,
    };
  }
}
