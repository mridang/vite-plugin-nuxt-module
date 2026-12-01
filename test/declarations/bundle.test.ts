import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from '@jest/globals';

import { FIXTURE_TSCONFIG, fixture, output } from '../utils/fixture.js';

import {
  ASSET_IMPORT,
  CSS_MODULE_IMPORT,
  emitBundledTypes,
  mergedCompilerOptions,
  STRING_ASSET_IMPORT,
} from '../../src/declarations/bundle.js';
import { pathExists } from '../utils/fs.js';
import { isRecord } from '../../src/is-record.js';
import type { RolldownPlugin } from 'rolldown';

const TYPE_ERROR_TS2322_PATTERN = /1 type error\(s\)[\s\S]*TS2322/u;
const DEP_PATTERN = /^dep/u;
const MISSING_NAMESPACE_PATTERN = /TS2503: Cannot find namespace/u;
const TEMPLATE_LIQUID_STRING_PATTERN =
  /^(?![\s\S]*from ["']\.\/template\.liquid)[\s\S]*: string/u;
const DEP_TYPE_EXPORT_PATTERN = /^export type \* from "dep";$/mu;
const FX_PATTERN = /^fx($|\/)/u;
const STYLES_CONST_PATTERN =
  /const (\w+): \{\s*readonly \[key: string\]: string;?\s*\};[\s\S]*\1 as styles/u;
const OWN_CODE_PATTERN = /OWN_CODE: careful/u;

/** Writes the bundled declarations of `src/index.ts` of a fixture into its `dist`. */
const emit = async (
  root: string,
  external: RegExp[] = [],
  options: Partial<Parameters<typeof emitBundledTypes>[0]> = {},
) =>
  emitBundledTypes({
    root,
    entry: { index: path.join(root, 'src/index.ts') },
    tsconfig: path.join(root, 'tsconfig.json'),
    external,
    exts: ['.mjs'],
    outDir: path.join(root, 'dist'),
    ...options,
  });

describe('mergedCompilerOptions', () => {
  it('merges paths and lets the second options win otherwise', () => {
    expect(
      mergedCompilerOptions(
        { paths: { a: ['/a'] }, types: ['x'] },
        { paths: { b: ['/b'] }, types: ['y'] },
      ),
    ).toEqual({ paths: { a: ['/a'], b: ['/b'] }, types: ['y'] });
  });
});

describe('ASSET_IMPORT', () => {
  it.each([
    ['./x.css?inline', true],
    ['./template.liquid', true],
    ['./x.ts', false],
  ])('treats %s as an asset: %s', (id, expected) => {
    expect(ASSET_IMPORT.test(id)).toBe(expected);
  });
});

describe('STRING_ASSET_IMPORT', () => {
  it.each([
    ['./x.css?inline', true],
    ['./template.liquid', true],
    ['./logo.svg?react', false],
    ['./worker.ts?worker', false],
    ['./x.module.css', false],
    ['./x.module.css?inline', true],
  ])('types %s as a string: %s', (id, expected) => {
    expect(STRING_ASSET_IMPORT.test(id)).toBe(expected);
  });
});

describe('CSS_MODULE_IMPORT', () => {
  it.each([
    ['./x.module.css', true],
    ['./x.module.scss', true],
    ['./x.css', false],
  ])('types %s as a class map: %s', (id, expected) => {
    expect(CSS_MODULE_IMPORT.test(id)).toBe(expected);
  });
});

describe('emitBundledTypes', () => {
  it('fails on a type error the declaration emit itself lets through', async () => {
    const root = await fixture({
      'package.json': JSON.stringify({ name: 'fx', type: 'module' }),
      'tsconfig.json': FIXTURE_TSCONFIG,
      'src/index.ts': 'export const x: number = "s";\n',
    });
    await expect(emit(root)).rejects.toThrow(TYPE_ERROR_TS2322_PATTERN);
  }, 60_000);

  it.each(['warn', 'off'] as const)(
    'writes the declarations despite a type error in the sources with typeCheck %s',
    async (typeCheck) => {
      const root = await fixture({
        'package.json': JSON.stringify({ name: 'fx', type: 'module' }),
        'tsconfig.json': FIXTURE_TSCONFIG,
        'src/index.ts': 'export const x: number = "s";\n',
      });
      await emit(root, [], { typeCheck, warn: () => {} });
      expect(await output(root, 'dist/index.d.mts')).toContain(
        'declare const x: number',
      );
    },
    60_000,
  );

  it.each([
    ['warn', [expect.stringMatching(TYPE_ERROR_TS2322_PATTERN)]],
    ['off', []],
  ] as const)(
    'reports a type error in the sources with typeCheck %s as %j',
    async (typeCheck, expected) => {
      const root = await fixture({
        'package.json': JSON.stringify({ name: 'fx', type: 'module' }),
        'tsconfig.json': FIXTURE_TSCONFIG,
        'src/index.ts': 'export const x: number = "s";\n',
      });
      const warned: string[] = [];
      await emit(root, [], {
        typeCheck,
        warn: (message) => {
          warned.push(message);
        },
      });
      expect(warned).toEqual(expected);
    },
    60_000,
  );

  it('reports a type error of the written declarations with typeCheck warn', async () => {
    const root = await fixture(
      {
        'package.json': JSON.stringify({ name: 'fx', type: 'module' }),
        'tsconfig.json': FIXTURE_TSCONFIG,
        'node_modules/dep/package.json': JSON.stringify({
          name: 'dep',
          types: './index.d.ts',
        }),
        'node_modules/dep/index.d.ts': 'export interface Props { a: number }\n',
        'src/types.ts': 'export type * from "dep";\n',
        'src/index.ts':
          'import type { Props } from "./types";\nexport * from "./types";\nexport type MyProps = Props & { b: string };\nexport const f = (p: MyProps): number => p.a;\n',
      },
      { link: ['typescript'] },
    );
    const warned: string[] = [];
    await emit(root, [DEP_PATTERN], {
      typeCheck: 'warn',
      warn: (message) => {
        warned.push(message);
      },
    });
    expect(warned).toEqual([expect.stringMatching(MISSING_NAMESPACE_PATTERN)]);
  }, 60_000);

  it('declares the sources as they are now when it runs again in the same process', async () => {
    const root = await fixture({
      'package.json': JSON.stringify({ name: 'fx', type: 'module' }),
      'tsconfig.json': FIXTURE_TSCONFIG,
      'src/index.ts': 'export const before = 1;\n',
    });
    await emit(root);
    await writeFile(
      path.join(root, 'src/index.ts'),
      'export const after = 1;\n',
    );
    await emit(root);
    expect(await output(root, 'dist/index.d.mts')).toContain('after');
  }, 60_000);

  it('fails when the written declarations do not type-check (a namespace the bundler never declares)', async () => {
    const root = await fixture(
      {
        'package.json': JSON.stringify({ name: 'fx', type: 'module' }),
        'tsconfig.json': FIXTURE_TSCONFIG,
        'node_modules/dep/package.json': JSON.stringify({
          name: 'dep',
          types: './index.d.ts',
        }),
        'node_modules/dep/index.d.ts': 'export interface Props { a: number }\n',
        'src/types.ts': 'export type * from "dep";\n',
        'src/index.ts':
          'import type { Props } from "./types";\nexport * from "./types";\nexport type MyProps = Props & { b: string };\nexport const f = (p: MyProps): number => p.a;\n',
      },
      { link: ['typescript'] },
    );
    await expect(emit(root, [DEP_PATTERN])).rejects.toThrow(
      MISSING_NAMESPACE_PATTERN,
    );
  }, 60_000);

  it('types a string-valued asset import instead of importing a file that is not shipped', async () => {
    const root = await fixture({
      'package.json': JSON.stringify({ name: 'fx', type: 'module' }),
      'tsconfig.json': FIXTURE_TSCONFIG,
      'src/assets.d.ts':
        'declare module "*.liquid" { const text: string; export default text; }\n',
      'src/template.liquid': '<p>{{ x }}</p>',
      'src/index.ts':
        'export { default as template } from "./template.liquid";\n',
    });
    await emit(root);
    expect(await output(root, 'dist/index.d.mts')).toMatch(
      TEMPLATE_LIQUID_STRING_PATTERN,
    );
  }, 60_000);
});

describe('emitBundledTypes re-exports', () => {
  it("keeps a package's types a type-only star re-export when the entry reaches it through a module", async () => {
    const root = await fixture(
      {
        'package.json': JSON.stringify({ name: 'fx', type: 'module' }),
        'tsconfig.json': FIXTURE_TSCONFIG,
        'node_modules/dep/package.json': JSON.stringify({
          name: 'dep',
          types: './index.d.ts',
        }),
        'node_modules/dep/index.d.ts':
          'export declare const EVENTS: readonly string[];\nexport interface Event {\n  name: string;\n}\n',
        'src/types.ts': 'export type * from "dep";\n',
        'src/index.ts':
          'export * from "./types";\nexport const a = (): number => 1;\n',
      },
      { link: ['typescript'] },
    );
    await emit(root, [DEP_PATTERN]);
    expect(await output(root, 'dist/index.d.mts')).toMatch(
      DEP_TYPE_EXPORT_PATTERN,
    );
  }, 60_000);

  it('builds a package that imports its own name before its declarations exist', async () => {
    const root = await fixture({
      'package.json': JSON.stringify({
        name: 'fx',
        type: 'module',
        exports: {
          '.': { types: './dist/index.d.mts', import: './dist/index.mjs' },
          './sub': {
            types: './dist/lib/sub.d.mts',
            import: './dist/lib/sub.mjs',
          },
        },
      }),
      'tsconfig.json': FIXTURE_TSCONFIG,
      'src/lib/sub.ts': 'export interface SubT {\n  s: string;\n}\n',
      'src/index.ts':
        'import type { SubT } from "fx/sub";\nexport const s = (x: SubT): string => x.s;\n',
    });
    await emit(root, [FX_PATTERN], {
      entry: {
        index: path.join(root, 'src/index.ts'),
        'lib/sub': path.join(root, 'src/lib/sub.ts'),
      },
    });
    expect(await output(root, 'dist/index.d.mts')).toContain('from "fx/sub"');
  }, 60_000);
});

describe('emitBundledTypes assets', () => {
  const assetPackage = async () =>
    fixture({
      'package.json': JSON.stringify({ name: 'fx', type: 'module' }),
      'tsconfig.json': FIXTURE_TSCONFIG,
      'src/assets.d.ts': [
        'declare module "*.liquid" { const text: string; export default text; }',
        'declare module "*.module.css" { const c: { readonly [k: string]: string }; export default c; }',
        '',
      ].join('\n'),
      'src/template.liquid': '<p>{{ x }}</p>',
      'src/x.module.css': '.a { color: red }',
      'src/index.ts':
        'export { default as template } from "./template.liquid";\nexport { default as styles } from "./x.module.css";\n',
    });

  it('types a CSS module import as its class names, the object Vite makes of it', async () => {
    const root = await assetPackage();
    await emit(root);
    expect(await output(root, 'dist/index.d.mts')).toMatch(
      STYLES_CONST_PATTERN,
    );
  }, 60_000);

  it('maps every declaration to a file that exists', async () => {
    const root = await assetPackage();
    await emit(root);
    const sourceMap: unknown = JSON.parse(
      await output(root, 'dist/index.d.mts.map'),
    );
    const sources =
      isRecord(sourceMap) && Array.isArray(sourceMap.sources)
        ? sourceMap.sources.filter((source) => typeof source === 'string')
        : [];
    const exists = await Promise.all(
      sources.map(async (source) =>
        pathExists(path.resolve(root, 'dist', source)),
      ),
    );
    expect(sources.filter((_, index) => !exists[index])).toEqual([]);
  }, 60_000);
});

describe('emitBundledTypes warnings', () => {
  const warning: RolldownPlugin = {
    name: 'warns',
    buildStart() {
      // eslint-disable-next-line unicorn/no-this-outside-of-class -- a rolldown hook is called with its plugin context as this
      this.warn({ message: 'careful', code: 'OWN_CODE' });
    },
  };
  const plain = async () =>
    fixture({
      'package.json': JSON.stringify({ name: 'fx', type: 'module' }),
      'tsconfig.json': FIXTURE_TSCONFIG,
      'src/index.ts': 'export const a = 1;\n',
    });

  it('allows a plugin warning by the code its plugin gave it, like the JS build', async () => {
    const root = await plain();
    await emit(root, [], { plugins: [warning], allowWarnings: ['OWN_CODE'] });
    expect(await pathExists(path.join(root, 'dist/index.d.mts'))).toBe(true);
  }, 60_000);

  it('fails on a plugin warning that is not allowed, naming its code', async () => {
    await expect(
      emit(await plain(), [], { plugins: [warning] }),
    ).rejects.toThrow(OWN_CODE_PATTERN);
  }, 60_000);
});

describe('ASSET_IMPORT as rebuilt from its parts', () => {
  const old = new RegExp(
    [
      String.raw`\?[a-z]+$`,
      String.raw`\.(css|liquid|svg|png|jpe?g|gif|webp|woff2?)$`,
      String.raw`\.module\.(css|scss|sass|less|styl|stylus|pcss|postcss|sss)$`,
    ].join('|'),
    'u',
  );

  it.each([
    './x.css?inline',
    './x.liquid',
    './x.svg?react',
    './x.module.scss',
    './x.ts',
    './x.module.ts',
    'x?',
    '',
  ])('treats %j like the old pattern', (specifier) => {
    expect(ASSET_IMPORT.test(specifier)).toBe(old.test(specifier));
  });

  it('matches the old pattern on seeded random specifiers', () => {
    let state = 13;
    const random = (): number => {
      state = (Math.imul(state, 1_664_525) + 1_013_904_223 + 2 ** 32) % 2 ** 32;
      return state / 2 ** 32;
    };
    const pieces = [
      '.',
      'css',
      'scss',
      'module',
      'svg',
      'png',
      'jpg',
      'jpeg',
      '?',
      'raw',
      'x',
      '/',
    ];
    for (let index = 0; index < 20_000; index += 1) {
      let specifier = '';
      for (let position = 0; position < 5; position += 1) {
        specifier += pieces[Math.floor(random() * pieces.length)];
      }
      expect(ASSET_IMPORT.test(specifier)).toBe(old.test(specifier));
    }
  });

  it('agrees on a long adversarial input', () => {
    const specifier = `${'?a'.repeat(50_000)}.module.`;
    expect(ASSET_IMPORT.test(specifier)).toBe(old.test(specifier));
  });
});
