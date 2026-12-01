import { describe, expect, it } from '@jest/globals';

import { TypesEntry } from '../src/types-entry.js';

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
      'export interface ModuleOptions { a: string }\n',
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

  it('re-exports star exports from their own module', async () => {
    expect(
      await TypesEntry.declaration(
        'export interface ModuleOptions {}\nexport * from "./shared/types.mjs";\n',
        './module.mjs',
      ),
    ).toContain("export * from './shared/types.mjs'");
  });
});
