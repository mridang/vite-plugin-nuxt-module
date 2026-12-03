import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DeclarationExports } from './declaration-exports.js';
import { TYPES_ENTRY } from './defaults.js';

/** Module exports that extend a Nuxt interface, and where that interface is declared. */
const HOOKS: readonly {
  readonly name: string;
  readonly module: '#app' | '@nuxt/schema';
  readonly shim: string;
}[] = [
  {
    name: 'ModuleHooks',
    module: '@nuxt/schema',
    shim: '  interface NuxtHooks extends ModuleHooks {}',
  },
  {
    name: 'ModuleRuntimeHooks',
    module: '#app',
    shim: '  interface RuntimeNuxtHooks extends ModuleRuntimeHooks {}',
  },
  {
    name: 'ModuleRuntimeConfig',
    module: '@nuxt/schema',
    shim: '  interface RuntimeConfig extends ModuleRuntimeConfig {}',
  },
  {
    name: 'ModulePublicRuntimeConfig',
    module: '@nuxt/schema',
    shim: '  interface PublicRuntimeConfig extends ModulePublicRuntimeConfig {}',
  },
];

/**
 * The types entry `@nuxt/module-builder` writes next to a module (`types.d.mts`): the module's
 * public types plus `#app` / `@nuxt/schema` hooks and runtime config shims.
 */
export class TypesEntry {
  /**
   * The text of the types entry of a module whose declaration is `declaration` and whose entry
   * is `moduleFile` (`./module.mjs`).
   *
   * @param declaration - The module's declaration.
   * @param moduleFile - The module's entry, relative to the types entry.
   * @returns The types entry.
   */
  public static async declaration(
    declaration: string,
    moduleFile: string,
  ): Promise<string> {
    const { names, groups, stars } = await DeclarationExports.read(declaration);
    const declaresOptions = names.has('ModuleOptions');
    const hooks = HOOKS.filter((hook) => names.has(hook.name));
    const schemaImports = declaresOptions ? [] : ['NuxtModule'];
    const moduleImports = [
      ...(declaresOptions ? [] : ['default as Module']),
      ...hooks.map((hook) => hook.name),
    ];
    const appShims = hooks.flatMap((hook) =>
      hook.module === '#app' ? [hook.shim] : [],
    );
    const schemaShims = hooks.flatMap((hook) =>
      hook.module === '#app' ? [] : [hook.shim],
    );
    const moduleExports = declaresOptions
      ? []
      : [
          'export type ModuleOptions = typeof Module extends NuxtModule<infer O> ? Partial<O> : Record<string, any>',
        ];
    const named = groups
      .map(
        (group) =>
          `\nexport { ${group.names.map((n) => (n === 'default' ? '' : 'type ') + n).join(', ')} } from '${group.specifier ?? moduleFile}'`,
      )
      .join('\n');
    const starred = stars
      .map((specifier) => `\nexport * from '${specifier}'`)
      .join('\n');
    const text = `
  ${schemaImports.length > 0 ? `import type { ${schemaImports.join(', ')} } from '@nuxt/schema'` : ''}

${moduleImports.length > 0 ? `import type { ${moduleImports.join(', ')} } from '${moduleFile}'` : ''}

${appShims.length > 0 ? `declare module '#app' {\n${appShims.join('\n')}\n}\n` : ''}
${schemaShims.length > 0 ? `declare module '@nuxt/schema' {\n${schemaShims.join('\n')}\n}\n` : ''}
${moduleExports.length > 0 ? `\n${moduleExports.join('\n')}` : ''}
${named}
${starred}
`;
    return `${text.trim().replaceAll(/[\n\r]{3,}/gu, '\n\n')}\n`;
  }

  /**
   * Writes `types.d.mts` (`types.d.ts` for a `.js` build) next to the module, as
   * `@nuxt/module-builder` always does, whatever the manifest names. It is written last and
   * replaces anything at that path: a source of the module that happens to be written there
   * (`src/types.ts`, built next to the entries) would lose the hook and runtime config
   * augmentations consumers get from it.
   *
   * @param outDir - The output directory.
   * @param extension - The bundled entries' extension.
   * @returns Nothing once written.
   * @throws {Error} When the module's declaration was not written.
   */
  public static async write(outDir: string, extension: string): Promise<void> {
    const mjs = extension === '.mjs';
    const file = path.join(outDir, `${TYPES_ENTRY}${mjs ? '.d.mts' : '.d.ts'}`);
    const declaration = await readFile(
      path.join(outDir, mjs ? 'module.d.mts' : 'module.d.ts'),
      'utf8',
    );
    await writeFile(
      file,
      await TypesEntry.declaration(declaration, `./module${extension}`),
    );
  }
}
