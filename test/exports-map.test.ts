import { describe, expect, it } from '@jest/globals';

import { ExportsMap } from '../src/exports-map.js';

describe('ExportsMap.specifier', () => {
  it.each([
    ['tool', 'tool', '.'],
    ['tool/sub/x', 'tool', './sub/x'],
    ['@scope/tool/sub', '@scope/tool', './sub'],
  ])('splits %s', (specifier, name, subpath) => {
    expect(ExportsMap.specifier(specifier)).toEqual({ name, subpath });
  });
});

describe('ExportsMap.target', () => {
  it.each([
    ['a string', './i.mjs', '.', './i.mjs'],
    [
      'condition sugar',
      { types: './i.d.ts', import: './i.mjs' },
      '.',
      './i.mjs',
    ],
    [
      'nested conditions',
      { '.': { node: { import: './n.mjs' } } },
      '.',
      './n.mjs',
    ],
    [
      'a fallback array',
      { '.': [{ worker: './w.js' }, './i.js'] },
      '.',
      './i.js',
    ],
    [
      'a pattern',
      { './*': { import: './dist/*.mjs' } },
      './a/b',
      './dist/a/b.mjs',
    ],
    ['a require-only entry', { '.': { require: './i.cjs' } }, '.', undefined],
  ])('resolves %s', (_label, exportsField, subpath, expected) => {
    expect(new ExportsMap(exportsField).target(subpath)).toBe(expected);
  });
});

describe('ExportsMap.requireFiles', () => {
  it.each([
    [
      'condition sugar with a require target',
      { import: './dist/module.mjs', require: './dist/module.cjs' },
      ['dist/module.cjs'],
    ],
    [
      'a subpath map, pattern subpaths left out',
      {
        '.': { require: './dist/module.cjs' },
        './index': { require: './dist/index.cjs' },
        './runtime/*': { require: './dist/runtime/*.cjs' },
      },
      ['dist/module.cjs', 'dist/index.cjs'],
    ],
    ['no require condition', { import: './dist/module.mjs' }, []],
    ['a plain string target', { '.': './dist/module.mjs' }, []],
  ])('lists the files of %s', (_label, exportsField, expected) => {
    expect(new ExportsMap(exportsField).requireFiles()).toEqual(expected);
  });
});
