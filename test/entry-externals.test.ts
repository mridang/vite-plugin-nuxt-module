import { describe, expect, it } from '@jest/globals';

import { EntryExternals } from '../src/entry-externals.js';

describe('EntryExternals.render', () => {
  it.each([
    ['vite.mjs', './unplugin.mjs'],
    ['nested/vite.mjs', '../unplugin.mjs'],
    ['shared/a.b.mjs', '../unplugin.mjs'],
    ['vite.js', './unplugin.js'],
    ['vite.d.mts', './unplugin.mjs'],
    ['shared/a.d.cts', '../unplugin.cjs'],
    ['vite.d.ts', './unplugin.js'],
  ])('imports an entry from %s as %s', async (fileName, expected) => {
    const view = await EntryExternals.render(
      'import { x } from "nuxt-module-entry:unplugin";',
      fileName,
    );
    expect(view?.code).toBe(`import { x } from "${expected}";`);
  });

  it.each([
    ['vite.cjs', './unplugin.cjs'],
    ['shared/a.cjs', '../unplugin.cjs'],
  ])(
    'requires an entry from the CommonJS chunk %s as %s',
    async (fileName, expected) => {
      const view = await EntryExternals.render(
        'let x = require("nuxt-module-entry:unplugin");',
        fileName,
      );
      expect(view?.code).toBe(`let x = require("${expected}");`);
    },
  );

  it('imports an entry whose name has a directory from that directory', async () => {
    const view = await EntryExternals.render(
      'import { x } from "nuxt-module-entry:kit/index";',
      'shared/a.mjs',
    );
    expect(view?.code).toBe('import { x } from "../kit/index.mjs";');
  });

  it('leaves a chunk without entry imports alone', async () => {
    expect(
      await EntryExternals.render('import { x } from "./x.mjs";', 'vite.mjs'),
    ).toBeNull();
  });
});

describe('EntryExternals.nameOf', () => {
  it.each([
    ['nuxt-module-entry:unplugin', 'unplugin'],
    ['shared/a.mjs', undefined],
  ])('names the entry of %s as %s', (specifier, expected) => {
    expect(EntryExternals.nameOf(specifier)).toBe(expected);
  });
});

describe('EntryExternals.of', () => {
  const externals = new EntryExternals({
    module: '/pkg/src/module.ts',
    unplugin: '/pkg/src/unplugin.ts',
  });

  it.each([
    ['/pkg/src/unplugin.ts', 'nuxt-module-entry:unplugin'],
    ['/pkg/src/module.ts', 'nuxt-module-entry:module'],
    ['/pkg/src/plugins/a.ts', undefined],
  ])('gives %s the stand-in %s', (id, expected) => {
    expect(externals.of(id)).toBe(expected);
  });
});
