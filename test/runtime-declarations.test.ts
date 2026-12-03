import nodePath from 'node:path';
import { describe, expect, it } from '@jest/globals';

import { RuntimeDeclarations } from '../src/runtime-declarations.js';
import { FIXTURE_TSCONFIG, fixture, output } from './utils/fixture.js';
import { pathExists } from './utils/fs.js';
import type { RuntimeDeclarationsOptions } from '../src/runtime-declarations.js';

const LIB_X_IMPORT_PATTERN = /from ["']\.\/lib\/x\.js["']/u;
const UNRESOLVED_IMPORTS_PATTERN =
  /cannot resolve[\s\S]*#imports[\s\S]*prepare: true/u;

describe('RuntimeDeclarations.emit', () => {
  const module = async (
    files: Record<string, string>,
    link: string[] = ['typescript'],
  ): Promise<string> =>
    fixture(
      {
        'package.json': JSON.stringify({ name: 'mod', type: 'module' }),
        'tsconfig.json': FIXTURE_TSCONFIG,
        ...files,
      },
      { link },
    );
  const emit = async (
    root: string,
    scripts: string[],
    vues: string[] = [],
    check: Partial<Pick<RuntimeDeclarationsOptions, 'typeCheck' | 'warn'>> = {},
  ) =>
    new RuntimeDeclarations({
      root,
      runtimeDir: nodePath.join(root, 'src/runtime'),
      outDir: nodePath.join(root, 'dist'),
      scope: { runtimeDir: nodePath.join(root, 'src/runtime'), entries: {} },
      ...check,
    }).emit(
      scripts.map((f) => nodePath.join(root, f)),
      vues.map((f) => nodePath.join(root, f)),
    );

  it('declares every runtime script, with explicit extensions', async () => {
    const root = await module({
      'src/runtime/plugin.ts':
        'import type { X } from "./lib/x";\nexport const y = (x: X): number => x.n;\n',
      'src/runtime/lib/x.ts': 'export interface X { n: number }\n',
    });
    await emit(root, ['src/runtime/plugin.ts', 'src/runtime/lib/x.ts']);
    expect([
      await output(root, 'dist/runtime/plugin.d.ts'),
      await output(root, 'dist/runtime/lib/x.d.ts'),
    ]).toEqual([
      expect.stringMatching(LIB_X_IMPORT_PATTERN),
      expect.stringContaining('n: number'),
    ]);
  });

  it('types each runtime file with the project of a solution tsconfig that includes it', async () => {
    const project = (alias: string, include: string) =>
      JSON.stringify({
        extends: './tsconfig.base.json',
        compilerOptions: { paths: { '#imports': [alias] } },
        include: [include],
      });
    const root = await module({
      'tsconfig.json': JSON.stringify({
        files: [],
        references: [
          { path: './tsconfig.app.json' },
          { path: './tsconfig.server.json' },
        ],
      }),
      'tsconfig.base.json': FIXTURE_TSCONFIG,
      'tsconfig.app.json': project('./types/app.d.ts', 'src/runtime/app'),
      'tsconfig.server.json': project(
        './types/server.d.ts',
        'src/runtime/server',
      ),
      'types/app.d.ts': 'export declare const useApp: () => string;\n',
      'types/server.d.ts': 'export declare const useServer: () => number;\n',
      'src/runtime/app/a.ts':
        'import { useApp } from "#imports";\nexport const a = useApp();\n',
      'src/runtime/server/s.ts':
        'import { useServer } from "#imports";\nexport const s = useServer();\n',
    });
    await emit(root, ['src/runtime/app/a.ts', 'src/runtime/server/s.ts']);
    expect([
      await output(root, 'dist/runtime/app/a.d.ts'),
      await output(root, 'dist/runtime/server/s.d.ts'),
    ]).toEqual([
      expect.stringContaining('a: string'),
      expect.stringContaining('s: number'),
    ]);
  });

  it('declares a runtime .vue file through the vue-tsc of this plugin, which the module need not install', async () => {
    const root = await module(
      {
        'src/runtime/C.vue':
          '<script setup lang="ts">\ndefineProps<{ label: string }>();\n</script>\n<template><p>{{ label }}</p></template>\n',
      },
      ['typescript', 'vue'],
    );
    await emit(root, [], ['src/runtime/C.vue']);
    expect(await output(root, 'dist/runtime/C.vue.d.ts')).toContain(
      'label: string',
    );
  }, 60_000);

  it('fails on a runtime import TypeScript cannot resolve, whose types the declaration would lose', async () => {
    const root = await module({
      'src/runtime/plugin.ts':
        'import { defineNuxtPlugin } from "#imports";\nexport default defineNuxtPlugin(() => {});\n',
    });
    await expect(emit(root, ['src/runtime/plugin.ts'])).rejects.toThrow(
      UNRESOLVED_IMPORTS_PATTERN,
    );
  });

  it.each([
    ['warn', [expect.stringMatching(UNRESOLVED_IMPORTS_PATTERN)]],
    ['off', []],
  ] as const)(
    'declares a runtime import TypeScript cannot resolve with typeCheck %s, reporting %j',
    async (typeCheck, expected) => {
      const root = await module({
        'src/runtime/plugin.ts':
          'import { defineNuxtPlugin } from "#imports";\nexport default defineNuxtPlugin(() => {});\n',
      });
      const warned: string[] = [];
      await emit(root, ['src/runtime/plugin.ts'], [], {
        typeCheck,
        warn: (message) => {
          warned.push(message);
        },
      });
      expect([
        await pathExists(nodePath.join(root, 'dist/runtime/plugin.d.ts')),
        warned,
      ]).toEqual([true, expected]);
    },
  );

  it('types a runtime import through an ambient declaration the tsconfig compiles with', async () => {
    const root = await module({
      'src/shims.d.ts':
        'declare module "#imports" {\n  export function defineNuxtPlugin(setup: () => void): { plugin: true };\n}\n',
      'src/runtime/plugin.ts':
        'import { defineNuxtPlugin } from "#imports";\nexport default defineNuxtPlugin(() => {});\n',
    });
    await emit(root, ['src/runtime/plugin.ts']);
    expect(await output(root, 'dist/runtime/plugin.d.ts')).toContain(
      'plugin: true',
    );
  });
});
