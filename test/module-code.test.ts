import nodePath from 'node:path';
import { describe, expect, it } from '@jest/globals';

import { ModuleCode } from '../src/module-code.js';
import { fixture } from './utils/fixture.js';

describe('ModuleCode.isInside', () => {
  it.each([
    ['/m', '/m', true],
    ['/m', '/m/src/a.ts', true],
    ['/m', '/other/a.ts', false],
    ['/m/src', '/m/src-other/a.ts', false],
  ])('%s holds %s: %s', (dir, file, inside) => {
    expect(ModuleCode.isInside(dir, file)).toBe(inside);
  });
});

describe('ModuleCode.isModuleFile', () => {
  it.each([
    ['src/module.ts', true],
    ['.nuxt/types/plugins.d.ts', true],
    ['playground/app.vue', false],
    ['docs/guide.ts', false],
    ['test/a.test.ts', false],
    ['examples/a.ts', false],
    ['node_modules/pkg/index.ts', false],
    ['../outside.ts', false],
  ])('%s is module code: %s', (file, expected) => {
    expect(ModuleCode.isModuleFile(nodePath.join('/m', file), '/m')).toBe(
      expected,
    );
  });

  it("leaves out files of another app's .nuxt", () => {
    expect(ModuleCode.isModuleFile('/m/src/.nuxt/types/a.d.ts', '/m')).toBe(
      false,
    );
  });
});

describe('ModuleCode.isSourceScript', () => {
  it.each([
    ['a.ts', true],
    ['a.mjs', true],
    ['a.tsx', true],
    ['a.d.ts', false],
    ['a.d.mts', false],
    ['a.vue', false],
  ])('%s: %s', (file, expected) => {
    expect(ModuleCode.isSourceScript(file)).toBe(expected);
  });
});

describe('ModuleCode.relativeSpecifier', () => {
  it.each([
    ['/m/a/b.d.ts', '/m/a/c.d.ts', './c.d.ts'],
    ['/m/a/b.d.ts', '/m/d/c.d.ts', '../d/c.d.ts'],
  ])('from %s to %s is %s', (from, to, expected) => {
    expect(ModuleCode.relativeSpecifier(from, to)).toBe(expected);
  });
});

describe('ModuleCode.probe', () => {
  it.each([
    ['src/a.ts', 'src/a.ts'],
    ['src/a.js', 'src/a.ts'],
    ['src/c.js', 'src/c.tsx'],
    ['src/a', 'src/a.ts'],
    ['src/dir', 'src/dir/index.ts'],
  ])('finds %s as %s', async (specified, found) => {
    const root = await fixture(
      {
        'src/a.ts': '',
        'src/c.tsx': '',
        'src/dir/index.ts': '',
      },
      { link: [] },
    );
    expect(await ModuleCode.probe(nodePath.join(root, specified))).toBe(
      nodePath.join(root, found),
    );
  });

  it('finds nothing for a missing file', async () => {
    const root = await fixture({ 'src/a.ts': '' }, { link: [] });
    expect(
      await ModuleCode.probe(nodePath.join(root, 'src/b')),
    ).toBeUndefined();
  });
});
