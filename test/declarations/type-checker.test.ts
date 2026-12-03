import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from '@jest/globals';

import { FIXTURE_TSCONFIG, fixture } from '../utils/fixture.js';
import { TypeChecker } from '../../src/declarations/type-checker.js';
import { VueTools } from '../../src/declarations/vue.js';
import { isRecord } from '../../src/is-record.js';
import type { CompilerOverrides } from '../../src/declarations/type-checker.js';

const INDEX_TS2322_ERROR_PATTERN = /^src\/index\.ts\(1,14\): error TS2322/u;
const TS2688_PATTERN = /TS2688/u;
const COMP_VUE_TS2322_ERROR_PATTERN = /^src\/Comp\.vue\(2,7\): error TS2322/u;
const DIST_TS2503_ERROR_PATTERN = /dist\/index\.d\.mts\(1,17\): error TS2503/u;
const DIST_HEADERS_TS2307_ERROR_PATTERN =
  /dist\/utils\/headers\.d\.mts\(1,\d+\): error TS2307/u;

/** The compiler options of {@link FIXTURE_TSCONFIG}. */
const fixtureTsconfig: unknown = JSON.parse(FIXTURE_TSCONFIG);
const fixtureOptions =
  isRecord(fixtureTsconfig) && isRecord(fixtureTsconfig.compilerOptions)
    ? fixtureTsconfig.compilerOptions
    : {};

const sourceTypeErrors = async (
  root: string,
  tsconfig: string,
  options: { readonly overrides?: CompilerOverrides } = {},
): Promise<readonly string[]> =>
  new TypeChecker(root, tsconfig, options.overrides).sourceErrors([
    path.join(root, 'src/index.ts'),
  ]);

const declarationTypeErrors = async (
  root: string,
  tsconfig: string,
  outDir: string,
  files: readonly string[],
  overrides?: CompilerOverrides,
): Promise<readonly string[]> =>
  new TypeChecker(root, tsconfig, overrides).declarationErrors(outDir, files);

describe('TypeChecker.sourceErrors', () => {
  it('reports a type error of the sources, relative to the root', async () => {
    const root = await fixture({
      'package.json': '{}',
      'tsconfig.json': FIXTURE_TSCONFIG,
      'src/index.ts': 'export const x: number = "s";\n',
    });
    expect(
      await sourceTypeErrors(root, path.join(root, 'tsconfig.json')),
    ).toEqual([expect.stringMatching(INDEX_TS2322_ERROR_PATTERN)]);
  });

  it('reports nothing for sources that type-check', async () => {
    const root = await fixture({
      'package.json': '{}',
      'tsconfig.json': FIXTURE_TSCONFIG,
      'src/index.ts': 'export const x: number = 1;\n',
    });
    expect(
      await sourceTypeErrors(root, path.join(root, 'tsconfig.json')),
    ).toEqual([]);
  });

  it('reports an option error, as tsc -p does', async () => {
    const root = await fixture({
      'package.json': '{}',
      'tsconfig.json': JSON.stringify({
        compilerOptions: { ...fixtureOptions, types: ['nonexistent-types'] },
        include: ['src'],
      }),
      'src/index.ts': 'export const x: number = 1;\n',
    });
    expect(
      await sourceTypeErrors(root, path.join(root, 'tsconfig.json')),
    ).toEqual([expect.stringMatching(TS2688_PATTERN)]);
  });

  it('reports no option error for a tsconfig with node10 resolution', async () => {
    const root = await fixture({
      'package.json': '{}',
      'tsconfig.json': JSON.stringify({
        compilerOptions: {
          ...fixtureOptions,
          module: 'ESNext',
          moduleResolution: 'node',
          ignoreDeprecations: '6.0',
        },
        include: ['src'],
      }),
      'src/index.ts': 'export const x: number = 1;\n',
    });
    expect(
      await sourceTypeErrors(root, path.join(root, 'tsconfig.json')),
    ).toEqual([]);
  });

  it('leaves the tests under the source root out', async () => {
    const root = await fixture({
      'package.json': '{}',
      'tsconfig.json': FIXTURE_TSCONFIG,
      'src/index.ts': 'export const x: number = 1;\n',
      'src/index.test.ts': 'describe("x", () => {});\n',
      'src/__tests__/helper.ts': 'expect(1);\n',
    });
    expect(
      await sourceTypeErrors(root, path.join(root, 'tsconfig.json')),
    ).toEqual([]);
  });

  it('leaves out what the tsconfig includes that nothing shipped imports', async () => {
    const root = await fixture({
      'package.json': '{}',
      'tsconfig.json': JSON.stringify({
        compilerOptions: fixtureOptions,
        include: ['**/*'],
      }),
      'src/index.ts': 'export const x: number = 1;\n',
      'test/a.ts': 'export const t: number = "s";\n',
      'playground/app.ts': 'export const p: number = "s";\n',
    });
    expect(
      await sourceTypeErrors(root, path.join(root, 'tsconfig.json')),
    ).toEqual([]);
  });

  it('types the shipped sources with what the tsconfig includes, a global it declares among them', async () => {
    const root = await fixture({
      'package.json': '{}',
      'tsconfig.json': JSON.stringify({
        compilerOptions: fixtureOptions,
        include: ['src', 'globals.ts'],
      }),
      'globals.ts': 'declare global {\n  var appName: string;\n}\nexport {};\n',
      'src/index.ts': 'export const n: string = appName;\n',
    });
    expect(
      await sourceTypeErrors(root, path.join(root, 'tsconfig.json')),
    ).toEqual([]);
  });

  it('types the shipped sources with the ambient declarations the tsconfig includes', async () => {
    const root = await fixture({
      'package.json': '{}',
      'tsconfig.json': JSON.stringify({
        compilerOptions: fixtureOptions,
        include: ['src', 'types'],
      }),
      'types/app.d.ts':
        'declare module "#app-config" {\n  export const name: string;\n}\n',
      'src/index.ts':
        'import { name } from "#app-config";\nexport const n: string = name;\n',
    });
    expect(
      await sourceTypeErrors(root, path.join(root, 'tsconfig.json')),
    ).toEqual([]);
  });

  it("reads a .ts file's import of a component through vue-tsc when the module ships .vue files", async () => {
    const root = await fixture({
      'package.json': JSON.stringify({ name: 'fx', type: 'module' }),
      'tsconfig.json': JSON.stringify({
        compilerOptions: fixtureOptions,
        include: ['src'],
      }),
      'src/Comp.vue':
        '<script setup lang="ts">\nconst label: string = "hi";\n</script>\n<template><p>{{ label }}</p></template>\n',
      'src/index.ts': 'export { default as Comp } from "./Comp.vue";\n',
    });
    const vue = await VueTools.required(root, 'typing .vue files');
    expect(
      await new TypeChecker(
        root,
        path.join(root, 'tsconfig.json'),
        {},
        vue,
      ).sourceErrors([
        path.join(root, 'src/index.ts'),
        path.join(root, 'src/Comp.vue'),
      ]),
    ).toEqual([]);
  });

  it('reports a type error inside a shipped .vue file at its place in the file', async () => {
    const root = await fixture({
      'package.json': JSON.stringify({ name: 'fx', type: 'module' }),
      'tsconfig.json': JSON.stringify({
        compilerOptions: fixtureOptions,
        include: ['src'],
      }),
      'src/Comp.vue':
        '<script setup lang="ts" generic="T">\nconst label: string = 1;\n</script>\n<template><p>{{ label }}</p></template>\n',
      'src/index.ts': 'export { default as Comp } from "./Comp.vue";\n',
      'src/playground.ts': 'export const unshipped = 1;\n',
    });
    const vue = await VueTools.required(root, 'typing .vue files');
    expect(
      await new TypeChecker(
        root,
        path.join(root, 'tsconfig.json'),
        {},
        vue,
      ).sourceErrors([
        path.join(root, 'src/index.ts'),
        path.join(root, 'src/Comp.vue'),
      ]),
    ).toEqual([expect.stringMatching(COMP_VUE_TS2322_ERROR_PATTERN)]);
  });

  it('takes an import of a #build template as the app supplies it', async () => {
    const root = await fixture({
      'package.json': '{}',
      'tsconfig.json': FIXTURE_TSCONFIG,
      'src/index.ts':
        'import bundle from "#build/icon-bundle";\nexport const b: unknown = bundle;\n',
    });
    expect(
      await sourceTypeErrors(root, path.join(root, 'tsconfig.json')),
    ).toEqual([]);
  });

  it('checks under the compiler options the declarations are emitted with', async () => {
    const root = await fixture(
      {
        'package.json': '{}',
        'tsconfig.json': FIXTURE_TSCONFIG,
        'vendor/schema/index.d.ts':
          'export interface Module {\n  name: string;\n}\n',
        'src/index.ts':
          'import type { Module } from "schema";\nexport const m: Module = { name: "m" };\n',
      },
      { link: ['typescript'] },
    );
    expect(
      await sourceTypeErrors(root, path.join(root, 'tsconfig.json'), {
        overrides: { paths: { schema: [path.join(root, 'vendor/schema')] } },
      }),
    ).toEqual([]);
  });
});

describe('TypeChecker.declarationErrors', () => {
  it('leaves out a written declaration only an ambient declaration reaches', async () => {
    const root = await fixture({
      'package.json': '{}',
      'tsconfig.json': JSON.stringify({
        compilerOptions: fixtureOptions,
        include: ['src', 'types'],
      }),
      'src/index.ts': 'export {};\n',
      'types/app.d.ts': '/// <reference path="../dist/runtime/x.d.ts" />\n',
      'dist/runtime/x.d.ts': 'export type A = missing_ns.B;\n',
      'dist/index.d.mts': 'export type I = number;\n',
    });
    expect(
      await declarationTypeErrors(
        root,
        path.join(root, 'tsconfig.json'),
        path.join(root, 'dist'),
        [path.join(root, 'dist/index.d.mts')],
      ),
    ).toEqual([]);
  });

  it("reads the declarations with the app types the module's tsconfig includes", async () => {
    const root = await fixture({
      'package.json': '{}',
      'tsconfig.json': JSON.stringify({
        compilerOptions: fixtureOptions,
        include: ['src', 'types'],
      }),
      'src/index.ts': 'export {};\n',
      'types/router.d.ts':
        'declare module "typed-router" {\n  export interface RouteMapApp {\n    home: string;\n  }\n}\n',
      'dist/index.d.mts':
        'import type { RouteMapApp } from "typed-router";\nexport type R = RouteMapApp;\n',
    });
    expect(
      await declarationTypeErrors(
        root,
        path.join(root, 'tsconfig.json'),
        path.join(root, 'dist'),
        [path.join(root, 'dist/index.d.mts')],
      ),
    ).toEqual([]);
  });

  it('reports an import a declaration written file by file cannot resolve', async () => {
    const root = await fixture({
      'package.json': '{}',
      'tsconfig.json': FIXTURE_TSCONFIG,
      'dist/index.d.mts': 'export type I = number;\n',
      'dist/utils/headers.d.mts':
        'import type { H } from "../types/headers.js";\nexport type T = H;\n',
    });
    expect(
      await new TypeChecker(
        root,
        path.join(root, 'tsconfig.json'),
      ).declarationErrors(
        path.join(root, 'dist'),
        [path.join(root, 'dist/index.d.mts')],
        [path.join(root, 'dist/utils/headers.d.mts')],
      ),
    ).toEqual([expect.stringMatching(DIST_HEADERS_TS2307_ERROR_PATTERN)]);
  });

  it('reports a relative import of a written declaration that resolves outside the output', async () => {
    const root = await fixture(
      {
        'package.json': '{}',
        'tsconfig.json': FIXTURE_TSCONFIG,
        'node_modules/vue/package.json': JSON.stringify({
          name: 'vue',
          types: 'index.d.ts',
        }),
        'node_modules/vue/index.d.ts': 'export type ExtractPropTypes<T> = T;\n',
        'dist/index.d.mts': 'export type I = number;\n',
        'dist/runtime/x.d.ts':
          'export type T = import("../../node_modules/vue").ExtractPropTypes<{}>;\n',
      },
      { link: ['typescript'] },
    );
    expect(
      await new TypeChecker(
        root,
        path.join(root, 'tsconfig.json'),
      ).declarationErrors(
        path.join(root, 'dist'),
        [path.join(root, 'dist/index.d.mts')],
        [path.join(root, 'dist/runtime/x.d.ts')],
      ),
    ).toEqual([
      'dist/runtime/x.d.ts: error: "../../node_modules/vue" resolves outside the output',
    ]);
  });

  it('leaves a package a declaration written file by file imports to the consuming app', async () => {
    const root = await fixture({
      'package.json': '{}',
      'tsconfig.json': FIXTURE_TSCONFIG,
      'dist/index.d.mts': 'export type I = number;\n',
      'dist/runtime/x.d.ts':
        'import type { D } from "#app-alias/database";\nexport type T = D;\n',
    });
    expect(
      await new TypeChecker(
        root,
        path.join(root, 'tsconfig.json'),
      ).declarationErrors(
        path.join(root, 'dist'),
        [path.join(root, 'dist/index.d.mts')],
        [path.join(root, 'dist/runtime/x.d.ts')],
      ),
    ).toEqual([]);
  });

  it('leaves the other errors of a declaration written file by file to it', async () => {
    const root = await fixture({
      'package.json': '{}',
      'tsconfig.json': FIXTURE_TSCONFIG,
      'dist/index.d.mts': 'export type I = number;\n',
      'dist/runtime/x.d.ts': 'export type A = missing_ns.B;\n',
    });
    expect(
      await new TypeChecker(
        root,
        path.join(root, 'tsconfig.json'),
      ).declarationErrors(
        path.join(root, 'dist'),
        [path.join(root, 'dist/index.d.mts')],
        [path.join(root, 'dist/runtime/x.d.ts')],
      ),
    ).toEqual([]);
  });

  it('reports an error inside the written declarations only', async () => {
    const root = await fixture({
      'package.json': '{}',
      'tsconfig.json': FIXTURE_TSCONFIG,
      'dist/index.d.mts': 'export type A = missing_ns.B;\n',
    });
    expect(
      await declarationTypeErrors(
        root,
        path.join(root, 'tsconfig.json'),
        path.join(root, 'dist'),
        [path.join(root, 'dist/index.d.mts')],
      ),
    ).toEqual([expect.stringMatching(DIST_TS2503_ERROR_PATTERN)]);
  });

  it("leaves a dependency's own declarations to it", async () => {
    const root = await fixture(
      {
        'package.json': '{}',
        'tsconfig.json': FIXTURE_TSCONFIG,
        'node_modules/dep/package.json': JSON.stringify({
          name: 'dep',
          types: './index.d.ts',
        }),
        'node_modules/dep/index.d.ts': 'export type B = broken_ns.C;\n',
        'dist/index.d.mts': 'export type { B } from "dep";\n',
      },
      { link: ['typescript'] },
    );
    await mkdir(path.join(root, 'src'), { recursive: true });
    await writeFile(path.join(root, 'src/index.ts'), 'export {};\n');
    expect(
      await declarationTypeErrors(
        root,
        path.join(root, 'tsconfig.json'),
        path.join(root, 'dist'),
        [path.join(root, 'dist/index.d.mts')],
      ),
    ).toEqual([]);
  });

  it('reads the declarations with the compiler options they were emitted under', async () => {
    const root = await fixture(
      {
        'package.json': '{}',
        'tsconfig.json': FIXTURE_TSCONFIG,
        'vendor/schema/index.d.ts': 'export interface Module {}\n',
        'dist/index.d.mts': 'export type M = import("schema").Module;\n',
      },
      { link: ['typescript'] },
    );
    expect(
      await declarationTypeErrors(
        root,
        path.join(root, 'tsconfig.json'),
        path.join(root, 'dist'),
        [path.join(root, 'dist/index.d.mts')],
        { paths: { schema: [path.join(root, 'vendor/schema')] } },
      ),
    ).toEqual([]);
  });
});
