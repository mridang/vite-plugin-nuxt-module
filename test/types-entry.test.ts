import { readFile } from 'node:fs/promises';
import nodePath from 'node:path';
import { describe, expect, it } from '@jest/globals';

import { TypesEntry } from '../src/types-entry.js';
import { fixture } from './utils/fixture.js';

describe('TypesEntry.declaration', () => {
  it('derives ModuleOptions from the module when it exports none', async () => {
    expect(
      await TypesEntry.declaration(
        'declare const _default: unknown;\nexport default _default;\n',
        './module.mjs',
      ),
    ).toContain(
      'export type ModuleOptions = typeof Module extends NuxtModule<infer O> ? Partial<O> : Record<string, any>',
    );
  });

  it("re-exports the module's own ModuleOptions as a type", async () => {
    const text = await TypesEntry.declaration(
      'interface ModuleOptions { a: string }\nexport { ModuleOptions };\n',
      './module.mjs',
    );
    expect([
      text.includes("export { type ModuleOptions } from './module.mjs'"),
      text.includes('NuxtModule'),
    ]).toEqual([true, false]);
  });

  it("extends the Nuxt hooks with the module's", async () => {
    const text = await TypesEntry.declaration(
      'export interface ModuleOptions {}\nexport interface ModuleRuntimeHooks {}\nexport interface ModuleHooks {}\n',
      './module.mjs',
    );
    expect([
      text.includes(
        "declare module '#app' {\n  interface RuntimeNuxtHooks extends ModuleRuntimeHooks {}\n}",
      ),
      text.includes(
        "declare module '@nuxt/schema' {\n  interface NuxtHooks extends ModuleHooks {}\n}",
      ),
    ]).toEqual([true, true]);
  });

  it('re-exports the values, then the types, a line each, as module-builder does', async () => {
    expect(
      await TypesEntry.declaration(
        'interface ModuleOptions {}\ninterface RedirectOptions {}\ndeclare const _default: unknown;\nexport { type ModuleOptions, type RedirectOptions, _default as default };\n',
        './module.mjs',
      ),
    ).toBe(
      "export { default } from './module.mjs'\n\nexport { type ModuleOptions, type RedirectOptions } from './module.mjs'\n",
    );
  });

  it('re-exports a type the declaration exports in place', async () => {
    expect(
      await TypesEntry.declaration(
        'export interface ModuleOptions {}\ndeclare const _default: unknown;\nexport { _default as default };\n',
        './module.mjs',
      ),
    ).toBe(
      "export { default } from './module.mjs'\n\nexport { type ModuleOptions } from './module.mjs'\n",
    );
  });

  it('re-exports the names of another package from it, first', async () => {
    expect(
      await TypesEntry.declaration(
        "import { Toc } from '@nuxtjs/mdc';\ninterface ModuleOptions {}\nexport { ModuleOptions, Toc };\n",
        './module.mjs',
      ),
    ).toBe(
      "export { type Toc } from '@nuxtjs/mdc'\n\nexport { type ModuleOptions } from './module.mjs'\n",
    );
  });

  it('re-exports star exports from their own module', async () => {
    expect(
      await TypesEntry.declaration(
        'export interface ModuleOptions {}\nexport * from "./shared/types.mjs";\n',
        './module.mjs',
      ),
    ).toContain("export * from './shared/types.mjs'");
  });
});

describe('TypesEntry.write', () => {
  const MODULE_DECLARATION =
    'interface ModuleOptions { a: number }\ndeclare const _default: unknown;\nexport { type ModuleOptions, _default as default };\n';

  it('writes the types entry next to the module', async () => {
    const root = await fixture({ 'dist/module.d.mts': MODULE_DECLARATION });
    await TypesEntry.write(nodePath.join(root, 'dist'), '.mjs');
    expect(
      await readFile(nodePath.join(root, 'dist/types.d.mts'), 'utf8'),
    ).toContain("export { type ModuleOptions } from './module.mjs'");
  });

  it('replaces a source of the module written at its path', async () => {
    const root = await fixture({
      'dist/module.d.mts': MODULE_DECLARATION,
      'dist/types.d.mts': 'export interface FromSources {}\n',
    });
    await TypesEntry.write(nodePath.join(root, 'dist'), '.mjs');
    expect(
      await readFile(nodePath.join(root, 'dist/types.d.mts'), 'utf8'),
    ).not.toContain('FromSources');
  });

  it('pairs with a .js build as types.d.ts', async () => {
    const root = await fixture({ 'dist/module.d.ts': MODULE_DECLARATION });
    await TypesEntry.write(nodePath.join(root, 'dist'), '.js');
    expect(
      await readFile(nodePath.join(root, 'dist/types.d.ts'), 'utf8'),
    ).toContain("from './module.js'");
  });
});
