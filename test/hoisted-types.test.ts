import nodePath from 'node:path';
import { describe, expect, it } from '@jest/globals';

import { HoistedTypes } from '../src/hoisted-types.js';
import { schemaInKit, starterModule, tree } from './utils/starter-module.js';

describe('HoistedTypes.paths', () => {
  it('maps @nuxt/schema to the copy @nuxt/kit has when the module cannot resolve it', async () => {
    const root = await tree(starterModule);
    const hoisted = await new HoistedTypes(root).paths();
    expect(hoisted['@nuxt/schema']).toEqual([nodePath.join(root, schemaInKit)]);
  });

  it("maps @nuxt/schema to the module's own copy when it has one", async () => {
    const root = await tree({
      ...starterModule,
      'node_modules/@nuxt/schema/package.json': JSON.stringify({
        name: '@nuxt/schema',
      }),
    });
    const hoisted = await new HoistedTypes(root).paths();
    expect(hoisted['@nuxt/schema']).toEqual([
      nodePath.join(root, 'node_modules/@nuxt/schema'),
    ]);
  });

  it('maps nothing for a module without Nuxt packages', async () => {
    expect(
      await new HoistedTypes(await tree({ 'package.json': '{}' })).paths(),
    ).toEqual({});
  });

  it('maps #app/nuxt into the installed nuxt, like nuxt-module-build', async () => {
    const root = await tree({
      'package.json': '{}',
      'node_modules/nuxt/package.json': '{}',
    });
    const hoisted = await new HoistedTypes(root).paths();
    expect(hoisted['#app/nuxt']).toEqual([
      nodePath.join(root, 'node_modules/nuxt/dist/app/nuxt'),
    ]);
  });
});

describe('HoistedTypes.compilerOptions', () => {
  it("adds @nuxt/schema to the tsconfig's types when the module resolves it", async () => {
    const root = await tree({
      ...starterModule,
      'tsconfig.json': JSON.stringify({ compilerOptions: { types: ['node'] } }),
      'node_modules/@nuxt/schema/package.json': JSON.stringify({
        name: '@nuxt/schema',
      }),
    });
    const options = await new HoistedTypes(root).compilerOptions(
      nodePath.join(root, 'tsconfig.json'),
    );
    expect(options.types).toEqual(['node', '@nuxt/schema']);
  });

  it('adds no types the module cannot resolve', async () => {
    const root = await tree(starterModule);
    const options = await new HoistedTypes(root).compilerOptions(
      nodePath.join(root, 'tsconfig.json'),
    );
    expect(options.types).toBeUndefined();
  });

  it("keeps the tsconfig's own paths, made absolute, next to the hoisted ones", async () => {
    const root = await tree({
      ...starterModule,
      'tsconfig.json': JSON.stringify({
        compilerOptions: { paths: { '~/*': ['./src/*'] } },
      }),
    });
    const options = await new HoistedTypes(root).compilerOptions(
      nodePath.join(root, 'tsconfig.json'),
    );
    expect(options.paths?.['~/*']).toEqual([nodePath.join(root, 'src/*')]);
  });
});
