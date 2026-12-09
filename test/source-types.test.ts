import { readFile } from 'node:fs/promises';
import nodePath from 'node:path';
import { describe, expect, it } from '@jest/globals';

import { SourceTypes } from '../src/source-types.js';
import { fixture } from './utils/fixture.js';

const MODULE_TYPES = [
  "import type { NuxtModule } from '@nuxt/schema'",
  '',
  "import type { default as Module } from './module.mjs'",
  '',
  'export type ModuleOptions = typeof Module extends NuxtModule<infer O> ? Partial<O> : Record<string, any>',
  'export * from "./module.mjs"',
  'export { default } from "./module.mjs"',
  '',
].join('\n');

/** The files SourceTypes writes for a module whose entry is `source`. */
async function written(
  source: string,
  files: Record<string, string> = {},
): Promise<[string, string]> {
  const root = await fixture(
    { 'src/module.ts': source, ...files },
    { link: [] },
  );
  const dir = nodePath.join(root, '.nuxt/module-builder');
  await SourceTypes.write(dir, nodePath.join(root, 'src/module.ts'));
  return [
    await readFile(nodePath.join(dir, 'module.d.mts'), 'utf8'),
    await readFile(nodePath.join(dir, 'types.d.mts'), 'utf8'),
  ];
}

describe('SourceTypes.write', () => {
  it('re-exports the sources and types the module options from its default export', async () => {
    expect(await written('export default {};\n')).toEqual([
      "export * from '../../src/module.js'\nexport { default } from '../../src/module.js'\n",
      MODULE_TYPES,
    ]);
  });

  it('re-exports no default when the entry has none', async () => {
    const [module] = await written('export const a = 1;\n');
    expect(module).toBe("export * from '../../src/module.js'\n");
  });

  it("augments Nuxt's interfaces with the ones the entry exports", async () => {
    const [, types] = await written(
      'export interface ModuleOptions {}\nexport interface ModuleHooks {}\nexport interface ModuleRuntimeHooks {}\nexport default {};\n',
    );
    expect(types).toBe(
      [
        "import type { ModuleHooks, ModuleRuntimeHooks } from './module.mjs'",
        '',
        "declare module '#app' {",
        '  interface RuntimeNuxtHooks extends ModuleRuntimeHooks {}',
        '}',
        '',
        "declare module '@nuxt/schema' {",
        '  interface NuxtHooks extends ModuleHooks {}',
        '}',
        '',
        'export * from "./module.mjs"',
        'export { default } from "./module.mjs"',
        '',
      ].join('\n'),
    );
  });

  it('follows star re-exports of relative files', async () => {
    const [, types] = await written(
      'export * from "./options";\nexport default {};\n',
      { 'src/options.ts': 'export interface ModuleOptions {}\n' },
    );
    expect(types.includes('NuxtModule')).toBe(false);
  });

  it('writes the module options as exported when a star re-export cannot be followed', async () => {
    const [, types] = await written(
      'export * from "pkg";\nexport default {};\n',
    );
    expect(types.includes('interface PublicRuntimeConfig extends')).toBe(true);
  });

  it('re-exports the path it is given in place of the entry', async () => {
    const root = await fixture(
      { 'src/module.ts': 'export default {};\n' },
      {
        link: [],
      },
    );
    const dir = nodePath.join(root, 'out');
    await SourceTypes.write(
      dir,
      nodePath.join(root, 'src/module.ts'),
      nodePath.join(dir, 'src/module.ts'),
    );
    expect(await readFile(nodePath.join(dir, 'module.d.mts'), 'utf8')).toBe(
      "export * from './src/module.js'\nexport { default } from './src/module.js'\n",
    );
  });
});

describe('SourceTypes.augmentsNuxtTypes', () => {
  it.each([
    ['export interface ModuleHooks {}\n', true],
    ['export const a = 1;\n', false],
  ])('%s: %s', async (source, expected) => {
    const root = await fixture({ 'src/module.ts': source }, { link: [] });
    expect(
      await SourceTypes.augmentsNuxtTypes(nodePath.join(root, 'src/module.ts')),
    ).toBe(expected);
  });
});
