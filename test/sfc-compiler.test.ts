import { describe, expect, it } from '@jest/globals';

import { SfcCompilerLoader } from '../src/sfc-compiler.js';
import { fixture } from './utils/fixture.js';

const NO_VUE_PATTERN = /vue is installed neither/u;

/** A fake `vue` package at `dir` whose SFC compiler names where it was installed. */
function fakeVue(dir: string, name: string) {
  return {
    [`${dir}/package.json`]: JSON.stringify({
      name: 'vue',
      type: 'module',
      exports: { './compiler-sfc': './compiler-sfc.mjs' },
    }),
    [`${dir}/compiler-sfc.mjs`]: `export const parse = () => ${JSON.stringify(name)};\n`,
  };
}

describe('SfcCompilerLoader.load', () => {
  it("loads the module's own Vue first", async () => {
    const root = await fixture(
      {
        'package.json': '{}',
        ...fakeVue('node_modules/vue', 'own'),
        ...fakeVue('node_modules/nuxt/node_modules/vue', 'nuxt'),
        'node_modules/nuxt/package.json': JSON.stringify({ name: 'nuxt' }),
      },
      { link: [] },
    );
    const compiler = await new SfcCompilerLoader(root).load();
    expect(compiler.parse('', { filename: 'C.vue' })).toBe('own');
  });

  it('loads the Vue of the Nuxt the module builds against when it has none of its own', async () => {
    const root = await fixture(
      {
        'package.json': '{}',
        'node_modules/nuxt/package.json': JSON.stringify({ name: 'nuxt' }),
        ...fakeVue('node_modules/nuxt/node_modules/vue', 'nuxt'),
      },
      { link: [] },
    );
    const compiler = await new SfcCompilerLoader(root).load();
    expect(compiler.parse('', { filename: 'C.vue' })).toBe('nuxt');
  });

  it('names where it looked when Vue is nowhere', async () => {
    const root = await fixture({ 'package.json': '{}' }, { link: [] });
    await expect(new SfcCompilerLoader(root).load()).rejects.toThrow(
      NO_VUE_PATTERN,
    );
  });
});
