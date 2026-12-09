import { readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from '@jest/globals';

import { FIXTURE_TSCONFIG, fixture, output } from '../utils/fixture.js';

import { BundledDeclarations } from '../../src/declarations/bundle.js';
import { pathExists } from '../utils/fs.js';
import { isRecord } from '../../src/is-record.js';
import type { BundledTypesOptions } from '../../src/declarations/bundle.js';
import type { RolldownPlugin } from 'rolldown';

const TYPE_ERROR_TS2322_PATTERN = /1 type error\(s\)[\s\S]*TS2322/u;
const DEP_PATTERN = /^dep/u;
const MODULE_DOC_COMMENT_PATTERN =
  /^\/\*\*\n \* The helpers of fx\.\n \*\n \* @module\n \*\/\nimport /u;
const SERVER_IMPORTS_IN_SOURCE_ORDER_PATTERN =
  /^import \{ handle \} from "dep-handler";\nimport \{ Options \} from "dep-types";\n/u;
const MISSING_NAMESPACE_PATTERN = /TS2503: Cannot find namespace/u;
const TEMPLATE_LIQUID_STRING_PATTERN =
  /^(?![\s\S]*from ["']\.\/template\.liquid)[\s\S]*: string/u;
const DEP_TYPE_EXPORT_PATTERN = /^export type \* from "dep";$/mu;
const FX_PATTERN = /^fx($|\/)/u;
const STYLES_CONST_PATTERN =
  /const (\w+): \{\s*readonly \[key: string\]: string;?\s*\};[\s\S]*\1 as styles/u;
const OWN_CODE_PATTERN = /OWN_CODE: careful/u;
const UNRESOLVED_HEADERS_PATTERN =
  /dist\/utils\/headers\.d\.mts\(1,\d+\): error TS2307/u;

/** Writes the bundled declarations of `src/index.ts` of a fixture into its `dist`. */
const emit = async (
  root: string,
  external: RegExp[] = [],
  options: Partial<BundledTypesOptions> = {},
) =>
  new BundledDeclarations({
    root,
    entry: { index: path.join(root, 'src/index.ts') },
    sources: [path.join(root, 'src/index.ts')],
    tsconfig: path.join(root, 'tsconfig.json'),
    external,
    exts: ['.mjs'],
    outDir: path.join(root, 'dist'),
    ...options,
  }).emit();

describe('BundledDeclarations.merged', () => {
  it('merges paths and lets the second options win otherwise', () => {
    expect(
      BundledDeclarations.merged(
        { paths: { a: ['/a'] }, types: ['x'] },
        { paths: { b: ['/b'] }, types: ['y'] },
      ),
    ).toEqual({ paths: { a: ['/a'], b: ['/b'] }, types: ['y'] });
  });
});

describe('BundledDeclarations.emit', () => {
  it('writes the CommonJS declarations of the entries it names only', async () => {
    const root = await fixture({
      'package.json': JSON.stringify({ name: 'fx', type: 'module' }),
      'tsconfig.json': FIXTURE_TSCONFIG,
      'src/index.ts': 'export const a = 1;\n',
      'src/other.ts': 'export const b = 2;\n',
    });
    await emit(root, [], {
      entry: {
        index: path.join(root, 'src/index.ts'),
        other: path.join(root, 'src/other.ts'),
      },
      sources: [
        path.join(root, 'src/index.ts'),
        path.join(root, 'src/other.ts'),
      ],
      exts: ['.mjs', '.cjs'],
      commonjsEntry: { index: path.join(root, 'src/index.ts') },
    });
    const written = await readdir(path.join(root, 'dist'));
    expect(written.filter((file) => file.endsWith('.d.cts'))).toEqual([
      'index.d.cts',
    ]);
  }, 60_000);

  it('declares the entries with the project of a solution tsconfig that includes them', async () => {
    const root = await fixture({
      'package.json': JSON.stringify({ name: 'fx', type: 'module' }),
      'tsconfig.json': JSON.stringify({
        files: [],
        references: [{ path: './tsconfig.node.json' }],
      }),
      'tsconfig.base.json': FIXTURE_TSCONFIG,
      'tsconfig.node.json': JSON.stringify({
        extends: './tsconfig.base.json',
        compilerOptions: { paths: { '#options': ['./types/options.d.ts'] } },
        include: ['src'],
      }),
      'types/options.d.ts': 'export interface Options {\n  n: number;\n}\n',
      'src/index.ts':
        'import type { Options } from "#options";\nexport const options: Options = { n: 1 };\n',
    });
    await emit(root);
    expect(await output(root, 'dist/index.d.mts')).toContain('n: number');
  });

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

  it('fails when a declaration written file by file imports one that is not shipped', async () => {
    const root = await fixture({
      'package.json': JSON.stringify({ name: 'fx', type: 'module' }),
      'tsconfig.json': FIXTURE_TSCONFIG,
      'src/index.ts': 'export const a = 1;\n',
      'dist/utils/headers.d.mts':
        'import type { H } from "../types/headers.js";\nexport type T = H;\n',
    });
    await expect(emit(root)).rejects.toThrow(UNRESOLVED_HEADERS_PATTERN);
  }, 60_000);

  it('checks the written declarations after what is written beside them', async () => {
    const root = await fixture({
      'package.json': JSON.stringify({ name: 'fx', type: 'module' }),
      'tsconfig.json': FIXTURE_TSCONFIG,
      'src/index.ts': 'export const a = 1;\n',
      'dist/runtime/a.d.ts':
        'import type { T } from "../types.mjs";\nexport type A = T;\n',
    });
    await expect(
      new BundledDeclarations({
        root,
        entry: { index: path.join(root, 'src/index.ts') },
        sources: [path.join(root, 'src/index.ts')],
        tsconfig: path.join(root, 'tsconfig.json'),
        external: [],
        exts: ['.mjs'],
        outDir: path.join(root, 'dist'),
      }).emit(async () =>
        writeFile(path.join(root, 'dist/types.d.mts'), 'export type T = 1;\n'),
      ),
    ).resolves.toBeUndefined();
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

describe('BundledDeclarations.emit re-exports', () => {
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

  it.each([
    ['dist/index.d.mts', 'import { Arrayable } from "./util.mjs"'],
    ['dist/index.d.cts', 'import { Arrayable } from "./util.cjs"'],
  ])(
    'imports in %s the types of another entry that star re-exports a package from that entry',
    async (declaration, expected) => {
      const root = await fixture(
        {
          'package.json': JSON.stringify({ name: 'fx', type: 'module' }),
          'tsconfig.json': FIXTURE_TSCONFIG,
          'node_modules/dep/package.json': JSON.stringify({
            name: 'dep',
            types: './index.d.ts',
          }),
          'node_modules/dep/index.d.ts':
            'export type Arrayable<T> = T | T[];\n',
          'src/util.ts':
            'export type * from "dep";\nexport const asArray = <T>(value: T | T[]): T[] => (Array.isArray(value) ? value : [value]);\n',
          'src/index.ts':
            'import type { Arrayable } from "./util";\nexport interface Options {\n  allow: Arrayable<string>;\n}\nexport const allow = (options: Options): string[] => [options.allow].flat();\n',
        },
        { link: ['typescript'] },
      );
      const entry = {
        index: path.join(root, 'src/index.ts'),
        util: path.join(root, 'src/util.ts'),
      };
      await emit(root, [DEP_PATTERN], {
        entry,
        sources: Object.values(entry),
        exts: ['.mjs', '.cjs'],
        commonjsEntry: entry,
      });
      expect(await output(root, declaration)).toContain(expected);
    },
    60_000,
  );

  it('names another entry in an inferred import type by its declaration', async () => {
    const root = await fixture({
      'package.json': JSON.stringify({ name: 'fx', type: 'module' }),
      'tsconfig.json': FIXTURE_TSCONFIG,
      'src/unplugin.ts':
        'export interface Options {\n  a: string;\n}\nexport const plugin = (options?: Options): string => options?.a ?? "";\n',
      'src/vite.ts':
        'import { plugin } from "./unplugin";\nexport const vite = plugin;\n',
    });
    const entry = {
      unplugin: path.join(root, 'src/unplugin.ts'),
      vite: path.join(root, 'src/vite.ts'),
    };
    await emit(root, [], { entry, sources: Object.values(entry) });
    expect(await output(root, 'dist/vite.d.mts')).not.toContain(
      'import("./unplugin")',
    );
  }, 60_000);

  it('keeps the types a module of an entry imports back from that entry in its own declaration', async () => {
    const root = await fixture({
      'package.json': JSON.stringify({ name: 'fx', type: 'module' }),
      'tsconfig.json': FIXTURE_TSCONFIG,
      'src/types.ts':
        'import type { Options } from "./index";\nexport type Setup = (options: Options) => void;\n',
      'src/index.ts':
        'import type { Setup } from "./types";\nexport interface Options {\n  n: number;\n}\nexport const setup: Setup = () => {};\n',
      'src/util.ts': 'export const one = (): number => 1;\n',
    });
    const entry = {
      index: path.join(root, 'src/index.ts'),
      util: path.join(root, 'src/util.ts'),
    };
    await emit(root, [], { entry, sources: Object.values(entry) });
    expect(await output(root, 'dist/index.d.mts')).not.toContain(
      'from "./index.mjs"',
    );
  }, 60_000);

  it('keeps export default beside a type a CommonJS entry exports from a shared chunk', async () => {
    const root = await fixture({
      'package.json': JSON.stringify({ name: 'fx', type: 'module' }),
      'tsconfig.json': FIXTURE_TSCONFIG,
      'src/options.ts': 'export interface Options {\n  n: number;\n}\n',
      'src/index.ts':
        'import type { Options } from "./options";\nexport type { Options };\nexport default (options: Options): number => options.n;\n',
      'src/other.ts':
        'import type { Options } from "./options";\nexport type { Options };\nexport default (options: Options): string => String(options.n);\n',
    });
    const entry = {
      index: path.join(root, 'src/index.ts'),
      other: path.join(root, 'src/other.ts'),
    };
    await emit(root, [], {
      entry,
      sources: Object.values(entry),
      exts: ['.mjs', '.cjs'],
      commonjsEntry: entry,
    });
    expect(await output(root, 'dist/index.d.cts')).toContain('as default };');
  }, 60_000);
});

describe('BundledDeclarations.emit import order', () => {
  const twoEntries = async () => {
    const root = await fixture(
      {
        'package.json': JSON.stringify({ name: 'fx', type: 'module' }),
        'tsconfig.json': FIXTURE_TSCONFIG,
        'node_modules/dep-handler/package.json': JSON.stringify({
          name: 'dep-handler',
          types: './index.d.ts',
        }),
        'node_modules/dep-handler/index.d.ts':
          'export declare const handle: () => void;\n',
        'node_modules/dep-types/package.json': JSON.stringify({
          name: 'dep-types',
          types: './index.d.ts',
        }),
        'node_modules/dep-types/index.d.ts':
          'export interface Options {\n  name: string;\n}\n',
        'src/server.ts':
          'export { handle } from "dep-handler";\nexport type { Options } from "dep-types";\n',
        'src/index.ts':
          'export { handle } from "./server";\nexport type { Options } from "dep-types";\n',
      },
      { link: ['typescript'] },
    );
    const entry = {
      index: path.join(root, 'src/index.ts'),
      server: path.join(root, 'src/server.ts'),
    };
    await emit(root, [DEP_PATTERN], { entry, sources: Object.values(entry) });
    return root;
  };

  it("keeps an entry's type-only import of a package another entry imports first after its other imports", async () => {
    const root = await twoEntries();
    expect(await output(root, 'dist/server.d.mts')).toMatch(
      SERVER_IMPORTS_IN_SOURCE_ORDER_PATTERN,
    );
  }, 60_000);

  it('writes the declarations and none of the JavaScript of the build', async () => {
    const root = await twoEntries();
    const written = await readdir(path.join(root, 'dist'));
    expect(new Set(written)).toEqual(new Set(['index.d.mts', 'server.d.mts']));
  }, 60_000);
});

describe('BundledDeclarations.emit comments', () => {
  it("keeps the leading doc comment of an entry that only re-exports a package's exports", async () => {
    const root = await fixture(
      {
        'package.json': JSON.stringify({ name: 'fx', type: 'module' }),
        'tsconfig.json': FIXTURE_TSCONFIG,
        'node_modules/dep/package.json': JSON.stringify({
          name: 'dep',
          types: './index.d.ts',
        }),
        'node_modules/dep/index.d.ts':
          'export declare const a: number;\nexport interface Event {\n  name: string;\n}\n',
        'src/index.ts':
          '/**\n * The helpers of fx.\n *\n * @module\n */\n\nexport { a } from "dep";\nexport type { Event } from "dep";\n',
      },
      { link: ['typescript'] },
    );
    await emit(root, [DEP_PATTERN]);
    expect(await output(root, 'dist/index.d.mts')).toMatch(
      MODULE_DOC_COMMENT_PATTERN,
    );
  }, 60_000);
});

describe('BundledDeclarations.emit assets', () => {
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

describe('BundledDeclarations.emit warnings', () => {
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
