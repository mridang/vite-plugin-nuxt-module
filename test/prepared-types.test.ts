import { readFile } from 'node:fs/promises';
import nodePath from 'node:path';
import { describe, expect, it } from '@jest/globals';

import { PreparedTypes } from '../src/prepared-types.js';
import { fixture } from './utils/fixture.js';

describe('PreparedTypes.writeNodeAppDeclarations', () => {
  it("copies nuxt.d.ts without Nitro's server auto-imports, inlining the file that referenced them", async () => {
    const root = await fixture(
      {
        '.nuxt/nuxt.d.ts': [
          '/// <reference types="nuxt/app" />',
          '/// <reference path="types/plugins.d.ts" />',
          '/// <reference path="types/nitro.d.ts" />',
          '/// <reference path="types/nitro-imports.d.ts" />',
          '',
          'export {}',
        ].join('\n'),
        '.nuxt/types/nitro.d.ts': [
          '/// <reference path="./nitro-routes.d.ts" />',
          '/// <reference path="./nitro-imports.d.ts" />',
        ].join('\n'),
      },
      { link: [] },
    );
    const buildDir = nodePath.join(root, '.nuxt');
    const file = nodePath.join(buildDir, 'nuxt.module.d.ts');
    await PreparedTypes.writeNodeAppDeclarations(buildDir, file);
    expect(await readFile(file, 'utf8')).toBe(
      [
        '/// <reference types="nuxt/app" />',
        '/// <reference path="types/plugins.d.ts" />',
        '/// <reference path="types/nitro-routes.d.ts" />',
        '',
        'export {}',
      ].join('\n'),
    );
  });
});

describe('PreparedTypes.writeCompatibilityTsconfig', () => {
  it("drops the module's own paths, the ambient files and what Nuxt derives from the entry's directory", async () => {
    const root = await fixture(
      {
        '.nuxt/tsconfig.json': JSON.stringify({
          compilerOptions: {
            noEmit: true,
            paths: {
              mod: ['./module-builder/declarations/types.d.mts'],
              '#app': ['x'],
            },
          },
          files: ['../shims.d.ts'],
          include: [
            '../**/*',
            './module-builder/declarations/types.d.mts',
            '../src/dist/runtime',
          ],
          exclude: ['../dist', '../src/runtime/server'],
        }),
      },
      { link: [] },
    );
    const file = nodePath.join(root, '.nuxt/tsconfig.json');
    await PreparedTypes.writeCompatibilityTsconfig(file, root, {
      ownPaths: { mod: [] },
      ownTypes: nodePath.join(
        root,
        '.nuxt/module-builder/declarations/types.d.mts',
      ),
      entryPath: nodePath.join(root, 'src/module.ts'),
      ambient: [nodePath.join(root, 'shims.d.ts')],
    });
    expect(await readFile(file, 'utf8')).toBe(
      JSON.stringify(
        {
          compilerOptions: {
            noEmit: true,
            paths: { '#app': ['x'] },
            allowImportingTsExtensions: true,
          },
          include: ['../**/*'],
          exclude: ['../dist'],
        },
        null,
        2,
      ),
    );
  });
});
