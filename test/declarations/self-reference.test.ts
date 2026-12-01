import path from 'node:path';
import { describe, expect, it } from '@jest/globals';

import { fixture } from '../utils/fixture.js';
import { SelfReference } from '../../src/declarations/self-reference.js';

async function selfReferencing(
  exportsMap: unknown,
  tsconfig: Record<string, unknown> = {},
  files: Record<string, string> = {},
): Promise<string> {
  return fixture({
    'package.json': JSON.stringify({ name: 'pkg', exports: exportsMap }),
    'src/config.tsx': 'export default 1;',
    'src/index.ts': 'export { default as config } from "pkg/config";',
    'tsconfig.json': JSON.stringify(tsconfig),
    ...files,
  });
}

describe('SelfReference.typesTarget', () => {
  it.each([
    ['./dist/index.d.ts', './dist/index.d.ts'],
    ['./dist/index.js', './dist/index.d.ts'],
    ['./dist/module.mjs', './dist/module.d.mts'],
    [{ require: './dist/module.cjs' }, './dist/module.d.cts'],
    ['./README.md', undefined],
    [
      { import: { types: './dist/index.d.mts', default: './dist/index.mjs' } },
      './dist/index.d.mts',
    ],
  ])('finds the types target of %j', (entry, expected) => {
    expect(SelfReference.typesTarget(entry)).toBe(expected);
  });
});

describe('SelfReference.options', () => {
  it('maps a self-import of a subpath whose exports name no types to its source', async () => {
    const root = await selfReferencing({ './config': './dist/config.mjs' });
    const options = await new SelfReference(
      root,
      path.join(root, 'dist'),
      path.join(root, 'src'),
      path.join(root, 'tsconfig.json'),
    ).options();
    expect(options.compilerOptions?.paths['pkg/config']).toEqual([
      path.join(root, 'src/config.tsx'),
    ]);
  });

  it('maps an exports subpath whose types live in the declaration output to its source', async () => {
    const root = await selfReferencing({
      './config': {
        types: './dist/types/config.d.ts',
        default: './dist/config.js',
      },
    });
    const options = await new SelfReference(
      root,
      path.join(root, 'dist/types'),
      path.join(root, 'src'),
      path.join(root, 'tsconfig.json'),
    ).options();
    expect(options.compilerOptions?.paths['pkg/config']).toEqual([
      path.join(root, 'src/config.tsx'),
    ]);
  });

  it('maps an exports subpath to the entry of that name when it is named apart from its source', async () => {
    const root = await selfReferencing(
      { './config': { types: './dist/config.d.mts' } },
      {},
      { 'src/cfg/main.ts': 'export default 1;' },
    );
    const options = await new SelfReference(
      root,
      path.join(root, 'dist'),
      path.join(root, 'src'),
      path.join(root, 'tsconfig.json'),
      { config: path.join(root, 'src/cfg/main.ts') },
    ).options();
    expect(options.compilerOptions?.paths['pkg/config']).toEqual([
      path.join(root, 'src/cfg/main.ts'),
    ]);
  });

  it('keeps the self-reference a bare specifier in the declarations', async () => {
    const root = await selfReferencing({
      './config': { types: './dist/types/config.d.ts' },
    });
    const options = await new SelfReference(
      root,
      path.join(root, 'dist/types'),
      path.join(root, 'src'),
      path.join(root, 'tsconfig.json'),
    ).options();
    expect(options.aliasesExclude?.some((r) => r.test('pkg/config'))).toBe(
      true,
    );
  });

  it("keeps the tsconfig's own paths next to the self-references", async () => {
    const root = await selfReferencing(
      { './config': { types: './dist/types/config.d.ts' } },
      { compilerOptions: { paths: { '~/*': ['./src/*'] } } },
    );
    const options = await new SelfReference(
      root,
      path.join(root, 'dist/types'),
      path.join(root, 'src'),
      path.join(root, 'tsconfig.json'),
    ).options();
    expect(options.compilerOptions?.paths['~/*']).toEqual([
      path.join(root, 'src/*'),
    ]);
  });

  it('keeps the paths a tsconfig inherits through extends', async () => {
    const root = await selfReferencing(
      { './config': { types: './dist/types/config.d.ts' } },
      { extends: './tsconfig.base.json' },
      {
        'tsconfig.base.json': JSON.stringify({
          compilerOptions: { paths: { '~/*': ['src/*'] } },
        }),
      },
    );
    const options = await new SelfReference(
      root,
      path.join(root, 'dist/types'),
      path.join(root, 'src'),
      path.join(root, 'tsconfig.json'),
    ).options();
    expect(options.compilerOptions?.paths['~/*']).toEqual([
      path.join(root, 'src/*'),
    ]);
  });

  it("adds nothing when no source imports the package's own name", async () => {
    const root = await selfReferencing(
      { './config': { types: './dist/types/config.d.ts' } },
      {},
      { 'src/index.ts': 'export const a = 1;' },
    );
    expect(
      await new SelfReference(
        root,
        path.join(root, 'dist/types'),
        path.join(root, 'src'),
        path.join(root, 'tsconfig.json'),
      ).options(),
    ).toEqual({});
  });

  it('keeps the own paths of a tsconfig whose comments follow a path pattern', async () => {
    const root = await selfReferencing(
      { './config': { types: './dist/types/config.d.ts' } },
      {},
      {
        'tsconfig.json':
          '{ "compilerOptions": { "paths": { "~/*": ["./src/*"] } /* aliases */ } }',
      },
    );
    const options = await new SelfReference(
      root,
      path.join(root, 'dist/types'),
      path.join(root, 'src'),
      path.join(root, 'tsconfig.json'),
    ).options();
    expect(options.compilerOptions?.paths['~/*']).toEqual([
      path.join(root, 'src/*'),
    ]);
  });

  it('adds nothing when no exports target lies in the declaration output', async () => {
    const root = await selfReferencing({ '.': { types: './index.d.ts' } });
    expect(
      await new SelfReference(
        root,
        path.join(root, 'dist'),
        path.join(root, 'src'),
        path.join(root, 'tsconfig.json'),
      ).options(),
    ).toEqual({});
  });
});
