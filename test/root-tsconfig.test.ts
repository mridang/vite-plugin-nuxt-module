import nodePath from 'node:path';
import { describe, expect, it } from '@jest/globals';
import ts from 'typescript';

import { RootTsconfig } from '../src/root-tsconfig.js';
import { fixture } from './utils/fixture.js';

describe('RootTsconfig.hasReferences', () => {
  it.each([
    [{ files: [], references: [{ path: './.nuxt/tsconfig.app.json' }] }, true],
    [{ files: [], references: [] }, false],
    [{ extends: './.nuxt/tsconfig.json' }, false],
  ])('%j: %s', async (config, expected) => {
    const root = await fixture(
      { 'tsconfig.json': JSON.stringify(config) },
      { link: [] },
    );
    expect(RootTsconfig.hasReferences(ts, root)).toBe(expected);
  });

  it('reads none without a tsconfig', async () => {
    const root = await fixture({}, { link: [] });
    expect(RootTsconfig.hasReferences(ts, root)).toBe(false);
  });
});

describe('RootTsconfig.read', () => {
  it("merges the options of the tsconfigs it extends, apart from .nuxt's, with absolute paths", async () => {
    const root = await fixture(
      {
        'base.json': JSON.stringify({
          compilerOptions: { strict: true, outDir: 'out', types: ['node'] },
          exclude: ['ignored'],
        }),
        '.nuxt/tsconfig.json': JSON.stringify({
          compilerOptions: { jsx: 'preserve' },
        }),
        'tsconfig.json': `// a comment\n${JSON.stringify({
          extends: ['./base.json', './.nuxt/tsconfig.json'],
          compilerOptions: { noEmitOnError: false, paths: { '~/*': ['./*'] } },
          references: [{ path: './.nuxt/tsconfig.app.json' }],
        })}`,
      },
      { link: [] },
    );
    const read = RootTsconfig.read(ts, root);
    expect([read.compilerOptions, read.exclude, read.references]).toEqual([
      {
        strict: true,
        outDir: nodePath.join(root, 'out'),
        types: ['node'],
        noEmitOnError: false,
        paths: { '~/*': [nodePath.join(root, '*')] },
      },
      [nodePath.join(root, 'ignored')],
      true,
    ]);
  });

  it('keeps its own exclude over the ones it extends', async () => {
    const root = await fixture(
      {
        'base.json': JSON.stringify({ exclude: ['a'] }),
        'tsconfig.json': JSON.stringify({
          extends: './base.json',
          exclude: ['b'],
        }),
      },
      { link: [] },
    );
    expect(RootTsconfig.read(ts, root).exclude).toEqual([
      nodePath.join(root, 'b'),
    ]);
  });
});
