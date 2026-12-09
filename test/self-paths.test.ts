import nodePath from 'node:path';
import { describe, expect, it } from '@jest/globals';

import { SelfPaths } from '../src/self-paths.js';
import { fixture } from './utils/fixture.js';

const manifest = {
  name: 'mod',
  exports: {
    '.': { types: './dist/index.d.mts', import: './dist/index.mjs' },
    './module': { types: './dist/module.d.mts', import: './dist/module.mjs' },
    './server': './dist/server.mjs',
    './package.json': './package.json',
  },
};

describe('SelfPaths.of', () => {
  it("maps the package to src/module and each subpath into dist to its entry's source", () => {
    expect(
      SelfPaths.of('/m', manifest, '/m/dist', { server: '/m/src/srv.ts' }),
    ).toEqual({
      mod: ['/m/src/module'],
      'mod/module': ['/m/src/module'],
      'mod/server': ['/m/src/srv'],
    });
  });

  it('reads exports from publishConfig', () => {
    expect(
      SelfPaths.of(
        '/m',
        { name: 'mod', publishConfig: { exports: { './a': './dist/a.mjs' } } },
        '/m/dist',
        {},
      ),
    ).toEqual({ mod: ['/m/src/module'], 'mod/a': ['/m/src/a'] });
  });

  it('maps nothing for a package without a name', () => {
    expect(SelfPaths.of('/m', {}, '/m/dist', {})).toEqual({});
  });
});

describe('SelfPaths.declarations', () => {
  it("maps the package to the declarations' types.d.mts and its other subpaths to their declarations", async () => {
    const root = await fixture(
      {
        'src/module.ts': '',
        'src/server.ts': '',
        'src/runtime/plugin.ts': '',
      },
      { link: [] },
    );
    const dir = nodePath.join(root, '.nuxt/module-builder/declarations');
    const own = await SelfPaths.declarations(
      root,
      dir,
      'mod',
      {
        mod: [nodePath.join(root, 'src/module')],
        'mod/server': [nodePath.join(root, 'src/server')],
        'mod/plugin': [nodePath.join(root, 'src/runtime/plugin')],
        'mod/*': [nodePath.join(root, 'src/*')],
      },
      [nodePath.join(root, 'src/runtime')],
    );
    expect(own).toEqual({
      paths: {
        mod: [nodePath.join(dir, 'types.d.mts')],
        'mod/server': [nodePath.join(dir, 'src/server.d.ts')],
      },
      sources: [nodePath.join(root, 'src/server.ts')],
    });
  });
});

describe('SelfPaths.declarationFile', () => {
  it.each([
    ['src/a.ts', 'src/a.d.ts'],
    ['src/b.mts', 'src/b.d.mts'],
    ['src/c.cjs', 'src/c.d.cts'],
  ])('declares %s as %s', (source, declaration) => {
    expect(
      SelfPaths.declarationFile('/m', '/m/out', nodePath.join('/m', source)),
    ).toBe(nodePath.join('/m/out', declaration));
  });
});
