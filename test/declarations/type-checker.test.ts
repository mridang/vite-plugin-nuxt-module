import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from '@jest/globals';

import { FIXTURE_TSCONFIG, fixture } from '../utils/fixture.js';
import { TypeChecker } from '../../src/declarations/type-checker.js';
import { isRecord } from '../../src/is-record.js';
import type { CompilerOverrides } from '../../src/declarations/type-checker.js';

const INDEX_TS2322_ERROR_PATTERN = /^src\/index\.ts\(1,14\): error TS2322/u;
const TS2688_PATTERN = /TS2688/u;
const DIST_TS2503_ERROR_PATTERN = /dist\/index\.d\.mts\(1,17\): error TS2503/u;

/** The compiler options of {@link FIXTURE_TSCONFIG}. */
const fixtureTsconfig: unknown = JSON.parse(FIXTURE_TSCONFIG);
const fixtureOptions =
  isRecord(fixtureTsconfig) && isRecord(fixtureTsconfig.compilerOptions)
    ? fixtureTsconfig.compilerOptions
    : {};

const sourceTypeErrors = async (
  root: string,
  tsconfig: string,
  options: {
    readonly overrides?: CompilerOverrides;
    readonly sourceRoot?: string;
  } = {},
): Promise<readonly string[]> =>
  new TypeChecker(root, tsconfig, options.overrides).sourceErrors(
    options.sourceRoot,
  );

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

describe('TypeChecker.isSourceTest', () => {
  it.each([
    ['src/a.test.ts', true],
    ['src/deep/a.spec.tsx', true],
    ['src/__tests__/helper.ts', true],
    ['src/a.ts', false],
    ['scripts/a.test.ts', false],
  ])('reads %s as a test under src: %s', (file, expected) => {
    expect(TypeChecker.isSourceTest('/pkg', 'src', `/pkg/${file}`)).toBe(
      expected,
    );
  });
});

describe('TypeChecker.declarationErrors', () => {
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
