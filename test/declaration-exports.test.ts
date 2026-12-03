import { describe, expect, it } from '@jest/globals';

import { DeclarationExports } from '../src/declaration-exports.js';

describe('DeclarationExports.read', () => {
  it('groups the values apart from the types, each sorted by name', async () => {
    const exports = await DeclarationExports.read(
      'interface Z {}\ntype A = 1;\ndeclare const STRATEGIES: 1;\ndeclare enum Kind { A }\ndeclare const _default: unknown;\nexport { Z, A, STRATEGIES, Kind, _default as default };\n',
    );
    expect(exports.groups).toEqual([
      { names: ['Kind', 'STRATEGIES', 'default'] },
      { names: ['A', 'Z'] },
    ]);
  });

  it('counts the declarations exported in place', async () => {
    const exports = await DeclarationExports.read(
      'export interface ModuleOptions {}\nexport declare function setup(): void;\n',
    );
    expect(exports.groups).toEqual([
      { names: ['setup'] },
      { names: ['ModuleOptions'] },
    ]);
  });

  it('groups re-exports of other packages by package, before the rest', async () => {
    const exports = await DeclarationExports.read(
      "import { Toc, TocLink } from '@nuxtjs/mdc';\ninterface Own {}\nexport { Own, TocLink, Toc };\nexport { Tree } from 'minimark';\n",
    );
    expect(exports.groups).toEqual([
      { names: ['Toc', 'TocLink'], specifier: '@nuxtjs/mdc' },
      { names: ['Tree'], specifier: 'minimark' },
      { names: ['Own'] },
    ]);
  });

  it('re-exports a renamed export of another package by the name it exports', async () => {
    const exports = await DeclarationExports.read(
      "import { Toc as Contents } from '@nuxtjs/mdc';\nexport { Contents };\nexport { default as Shiki } from 'shiki';\n",
    );
    expect(exports.groups).toEqual([
      { names: ['Toc as Contents'], specifier: '@nuxtjs/mdc' },
      { names: ['default as Shiki'], specifier: 'shiki' },
    ]);
  });

  it("keeps a package's default or namespace the declaration imports as its own", async () => {
    const exports = await DeclarationExports.read(
      "import LogtoNodeClient from '@logto/node';\nimport * as h3 from 'h3';\nexport { LogtoNodeClient, h3 };\n",
    );
    expect(exports.groups).toEqual([{ names: ['LogtoNodeClient', 'h3'] }]);
  });

  it('reads export default as the default value', async () => {
    const exports = await DeclarationExports.read(
      'declare const _default: unknown;\nexport default _default;\n',
    );
    expect([...exports.names]).toEqual(['default']);
  });

  it('keeps the star re-exports apart, in order', async () => {
    const exports = await DeclarationExports.read(
      "export * from './b.mjs';\nexport * from './a.mjs';\n",
    );
    expect(exports.stars).toEqual(['./b.mjs', './a.mjs']);
  });
});
