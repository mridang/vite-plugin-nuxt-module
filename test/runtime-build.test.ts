import { readdir } from 'node:fs/promises';
import nodePath from 'node:path';
import { describe, expect, it } from '@jest/globals';

import { RuntimeBuild } from '../src/runtime-build.js';
import {
  buildFixture,
  FIXTURE_TSCONFIG,
  fixture,
  output,
} from './utils/fixture.js';
import { pathExists } from './utils/fs.js';
import { moduleRoot } from './utils/module-root.js';
import type { RuntimeOptions } from '../src/runtime-build.js';

const buildRuntime = async (options: RuntimeOptions): Promise<void> =>
  new RuntimeBuild(options).write();

const RUNTIME_X_IMPORT_PATTERN = /from ["']\.\.\/runtime\/x\.js["']/u;
const COUNT_STATEMENT_PATTERN = /^[ \t]*count;$/mu;
const NUXI_PREPARE_PATTERN = /nuxi prepare/u;
const OUTSIDE_SOURCE_ROOT_PATTERN = /outside the source root/u;
const CANNOT_EMIT_DECLARATIONS_PATTERN =
  /cannot emit declarations for the runtime/u;

describe('RuntimeBuild.write', () => {
  const build = async (root: string) =>
    buildRuntime({
      root,
      entry: {},
      runtimeDir: nodePath.join(root, 'src/runtime'),
      exclude: [],
      extension: '.mjs',
      dts: false,
      tsconfig: nodePath.join(root, 'tsconfig.json'),
      outDir: nodePath.join(root, 'dist'),
    });

  it('compiles Sass to CSS like mkdist, leaving partials and source stylesheets out', async () => {
    const root = await moduleRoot({
      'src/runtime/style.scss': "@use 'partial';",
      'src/runtime/_partial.scss': 'a { b: c }',
    });
    await build(root);
    expect([
      await readdir(nodePath.join(root, 'dist/runtime')),
      await output(root, 'dist/runtime/style.css'),
    ]).toEqual([['style.css'], "/* compiled */ @use 'partial';"]);
  });

  it('transpiles scripts with explicit specifiers and copies other files', async () => {
    const root = await moduleRoot({
      'src/runtime/plugin.ts':
        'import { x } from "./lib/x";\nexport default (): number => x;\n',
      'src/runtime/lib/x.ts': 'export const x: number = 1;\n',
      'src/runtime/data.json': '{}',
    });
    await build(root);
    expect([
      await output(root, 'dist/runtime/plugin.js'),
      await pathExists(nodePath.join(root, 'dist/runtime/data.json')),
    ]).toEqual([expect.stringContaining('from "./lib/x.js"'), true]);
  });

  it('ships a hand-written declaration as written', async () => {
    const root = await moduleRoot({
      'src/runtime/types.d.ts': 'export interface A {}',
    });
    await build(root);
    expect(await output(root, 'dist/runtime/types.d.ts')).toBe(
      'export interface A {}',
    );
  });

  it('writes a tree under the output directory it is given, not under runtime/', async () => {
    const root = await moduleRoot({
      'src/features/llms.ts': 'export const llms: number = 1;\n',
    });
    await buildRuntime({
      root,
      entry: {},
      runtimeDir: nodePath.join(root, 'src/features'),
      outSubdir: 'features',
      exclude: [],
      extension: '.mjs',
      dts: false,
      tsconfig: nodePath.join(root, 'tsconfig.json'),
      outDir: nodePath.join(root, 'dist'),
    });
    expect([
      await output(root, 'dist/features/llms.js'),
      await pathExists(nodePath.join(root, 'dist/runtime')),
    ]).toEqual([expect.stringContaining('export const llms'), false]);
  });

  it('imports a file another tree writes where that tree writes it, and writes no copy of it', async () => {
    const root = await moduleRoot({
      'src/runtime/x.ts': 'export const x: number = 1;\n',
      'src/features/llms.ts':
        "import { x } from '../runtime/x';\nexport const llms = x;\n",
    });
    await buildRuntime({
      root,
      entry: {},
      runtimeDir: nodePath.join(root, 'src/features'),
      outSubdir: 'features',
      siblings: [
        {
          directory: nodePath.join(root, 'src/runtime'),
          out: 'runtime',
        },
      ],
      exclude: [],
      extension: '.mjs',
      dts: false,
      tsconfig: nodePath.join(root, 'tsconfig.json'),
      outDir: nodePath.join(root, 'dist'),
    });
    expect([
      await output(root, 'dist/features/llms.js'),
      await pathExists(nodePath.join(root, 'dist/runtime/x.mjs')),
    ]).toEqual([expect.stringContaining('from "../runtime/x.js"'), false]);
  });
});

describe('runtime imports of bundled entries', () => {
  const files = {
    'package.json': JSON.stringify({
      name: 'mod',
      version: '1.0.0',
      type: 'module',
    }),
    'tsconfig.lib.json': FIXTURE_TSCONFIG,
    'src/runtime/x.ts':
      'export interface X {\n  n: number;\n}\nexport const makeX = (): X => ({ n: 1 });\n',
    'src/shared.ts':
      'import { makeX, type X } from "./runtime/x";\nexport const shared = (): X => makeX();\n',
    'src/deep/a.ts':
      'import { shared } from "../shared";\nexport { makeX } from "../runtime/x";\nexport const a = () => shared();\n',
    'src/other.ts':
      'import { shared } from "./shared";\nexport const other = () => shared();\n',
    'src/module.ts':
      'import { makeX } from "./runtime/x";\nexport default Object.assign((): void => {}, { getMeta: async () => ({ configKey: "mod" }), make: () => makeX() });\n',
  };
  const built = async () => {
    const root = await fixture(files);
    await buildFixture(
      root,
      { entry: { 'utils/a': 'src/deep/a.ts', other: 'src/other.ts' } },
      { build: { outDir: 'build/out' } },
    );
    const out = nodePath.join(root, 'build/out');
    const chunks = await readdir(nodePath.join(out, 'shared'));
    const shared = chunks.find((f) => f.endsWith('.mjs')) ?? '';
    return { out, shared };
  };

  it('imports them relative to each chunk under a nested output directory', async () => {
    const { out, shared } = await built();
    expect([
      await output(out, 'module.mjs'),
      await output(out, 'utils/a.mjs'),
      await output(out, `shared/${shared}`),
    ]).toEqual([
      expect.stringContaining('from "./runtime/x.js"'),
      expect.stringContaining('from "../runtime/x.js"'),
      expect.stringContaining('from "../runtime/x.js"'),
    ]);
  }, 60_000);

  it('types them relative to each declaration, written or inferred', async () => {
    const { out } = await built();
    expect([
      await output(out, 'module.d.mts'),
      await output(out, 'utils/a.d.mts'),
    ]).toEqual([
      expect.stringContaining('import("./runtime/x.js").X'),
      expect.stringMatching(RUNTIME_X_IMPORT_PATTERN),
    ]);
  }, 60_000);
});

describe('runtime imports of sources outside the runtime directory', () => {
  const files = {
    'package.json': JSON.stringify({
      name: 'mod',
      version: '1.0.0',
      type: 'module',
    }),
    'tsconfig.lib.json': FIXTURE_TSCONFIG,
    'src/module.ts':
      'export default Object.assign((): void => {}, { getMeta: async () => ({ configKey: "mod" }) });\n',
    'src/types/options.ts':
      'export interface Options {\n  strict: boolean;\n}\n',
    'src/utils/merge.ts':
      'export const merge = <T extends object>(value: T): T => ({ ...value });\n',
    'src/defaultConfig.ts':
      'import { merge } from "./utils/merge";\nimport type { Options } from "./types/options";\nexport const defaultConfig = (): Options => merge({ strict: true });\n',
    'src/runtime/server/limit.ts':
      'import { defaultConfig } from "../../defaultConfig";\nimport type { Options } from "../../types/options";\nexport const limit = (): Options => defaultConfig();\n',
  };
  const built = async (extra: Record<string, string> = {}) => {
    const root = await fixture({ ...files, ...extra });
    await buildFixture(root);
    return nodePath.join(root, 'dist');
  };

  it('writes each source the runtime imports, directly or not, at its path in the source root', async () => {
    const out = await built();
    expect([
      await output(out, 'defaultConfig.mjs'),
      await output(out, 'utils/merge.mjs'),
    ]).toEqual([
      expect.stringContaining('from "./utils/merge"'),
      expect.stringContaining('export const merge'),
    ]);
  }, 60_000);

  it('points the runtime at the sources it writes', async () => {
    const out = await built();
    expect(await output(out, 'runtime/server/limit.js')).toContain(
      'from "../../defaultConfig"',
    );
  }, 60_000);

  it('declares each source the runtime loads', async () => {
    const out = await built();
    expect(await output(out, 'defaultConfig.d.mts')).toContain(
      'export declare const defaultConfig',
    );
  }, 60_000);

  it('writes no JavaScript for a source the runtime reaches only through type imports', async () => {
    const out = await built();
    expect(await pathExists(nodePath.join(out, 'types/options.mjs'))).toBe(
      false,
    );
  }, 60_000);

  it('declares a source the runtime reaches only through type imports', async () => {
    const out = await built();
    expect(await output(out, 'types/options.d.mts')).toContain(
      'export interface Options',
    );
  }, 60_000);

  it('points a declaration at the declaration of a source it imports only for its types', async () => {
    const out = await built();
    expect(await output(out, 'runtime/server/limit.d.ts')).toContain(
      'from "../../types/options.mjs"',
    );
  }, 60_000);

  it('ships no declaration of a source a bundled entry re-exports whole', async () => {
    const out = await built({
      'src/module.ts':
        'export type * from "./types/options";\nexport default Object.assign((): void => {}, { getMeta: async () => ({ configKey: "mod" }) });\n',
    });
    expect(await pathExists(nodePath.join(out, 'types/options.d.mts'))).toBe(
      false,
    );
  }, 60_000);

  it('points a declaration at the bundled entry that re-exports the source it imports', async () => {
    const out = await built({
      'src/module.ts':
        'export type * from "./types/options";\nexport default Object.assign((): void => {}, { getMeta: async () => ({ configKey: "mod" }) });\n',
    });
    expect(await output(out, 'runtime/server/limit.d.ts')).toContain(
      'from "../../module.mjs"',
    );
  }, 60_000);

  it('ships no declaration of what only the replaced types source imports', async () => {
    const out = await built({
      'src/base.ts': 'export interface Base {\n  n: number;\n}\n',
      'src/types.ts':
        'import type { Base } from "./base";\nexport interface Settings { base: Base }\n',
      'src/runtime/server/settings.ts':
        'import type { Settings } from "../../types";\nexport const settings = (s: Settings): Settings => s;\n',
    });
    expect(await pathExists(nodePath.join(out, 'base.d.mts'))).toBe(false);
  }, 60_000);

  it("writes the sources a component's script imports", async () => {
    const out = await built({
      'src/utils/label.ts': 'export const label = "hello";\n',
      'src/runtime/components/Banner.vue':
        '<script setup lang="ts">\nimport { label } from "../../utils/label";\n</script>\n<template><p>{{ label }}</p></template>\n',
    });
    expect(await output(out, 'utils/label.mjs')).toContain(
      'export const label',
    );
  }, 60_000);

  it('fails when the runtime imports a script outside the source root', async () => {
    const root = await fixture({
      ...files,
      'shared/y.ts': 'export const y = 1;\n',
      'src/runtime/x.ts':
        'import { y } from "../../shared/y";\nexport const x = y;\n',
    });
    await expect(buildFixture(root)).rejects.toThrow(
      OUTSIDE_SOURCE_ROOT_PATTERN,
    );
  }, 60_000);
});

/** A module package of `files` (a `package.json` unless given) that installs this package's own TypeScript. */
async function tree(files: Record<string, string>): Promise<string> {
  return fixture(
    {
      'package.json': JSON.stringify({ name: 'mod', type: 'module' }),
      ...files,
    },
    { link: ['typescript'] },
  );
}

/** A tsconfig as `nuxi prepare` leaves a module: extending the generated one, whose `paths` hold `/*`. */
const prepared = {
  'tsconfig.json':
    '{\n  // https://nuxt.com/docs/guide/concepts/typescript\n  "extends": "./.nuxt/tsconfig.json"\n}\n',
  '.nuxt/tsconfig.json': JSON.stringify(
    {
      compilerOptions: {
        target: 'ESNext',
        module: 'ESNext',
        moduleResolution: 'Bundler',
        strict: true,
        skipLibCheck: true,
        types: [],
        paths: { '~/*': ['../*'], '#app': ['./app'] },
      },
      include: ['../src'],
    },
    null,
    2,
  ).replace('"include"', '/* generated by Nuxt */ "include"'),
  '.nuxt/app.d.ts': 'export interface NuxtApp { version: string }\n',
};

/** A fake Sass whose output names the file it compiled. */
const fakeSass = {
  'node_modules/sass/package.json': JSON.stringify({
    name: 'sass',
    type: 'module',
    exports: { '.': './index.mjs' },
  }),
  'node_modules/sass/index.mjs':
    // eslint-disable-next-line no-template-curly-in-string -- source text of a fixture module, not a template of this file
    'import { basename } from "node:path";\nexport const compile = (file) => ({ css: `/* compiled ${basename(file)} */` });\nexport const compileString = () => ({ css: "" });\n',
};

async function buildPrepared(root: string, dts = false): Promise<void> {
  await buildRuntime({
    root,
    entry: { module: nodePath.join(root, 'src/module.ts') },
    runtimeDir: nodePath.join(root, 'src/runtime'),
    exclude: [],
    extension: '.mjs',
    dts,
    outDir: nodePath.join(root, 'dist'),
  });
}

const built = async (root: string, file: string) =>
  output(root, nodePath.join('dist/runtime', file));

describe('buildRuntime of a prepared module', () => {
  it("keeps a declared class field under a prepared module's tsconfig (useDefineForClassFields)", async () => {
    const root = await tree({
      ...prepared,
      'src/runtime/counter.ts':
        'export class Counter {\n  count!: number;\n}\n',
    });
    await buildPrepared(root);
    expect(await built(root, 'counter.js')).toMatch(COUNT_STATEMENT_PATTERN);
  });

  it('drops a declared class field when the tsconfig turns useDefineForClassFields off', async () => {
    const root = await tree({
      'tsconfig.json': JSON.stringify({
        compilerOptions: { target: 'ESNext', useDefineForClassFields: false },
      }),
      'src/runtime/counter.ts':
        'export class Counter {\n  count!: number;\n}\n',
    });
    await buildPrepared(root);
    expect(await built(root, 'counter.js')).not.toMatch(
      COUNT_STATEMENT_PATTERN,
    );
  });

  it('fails when the module was not prepared, instead of guessing its compiler options', async () => {
    const root = await tree({
      'tsconfig.json': prepared['tsconfig.json'],
      'src/runtime/counter.ts': 'export class Counter {}\n',
    });
    await expect(buildPrepared(root)).rejects.toThrow(NUXI_PREPARE_PATTERN);
  });

  it("compiles a runtime stylesheet to CSS with the module's own Sass", async () => {
    const root = await tree({
      ...prepared,
      ...fakeSass,
      'src/runtime/assets/main.scss': 'a { b: c }',
    });
    await buildPrepared(root);
    expect([
      await built(root, 'assets/main.css'),
      await pathExists(nodePath.join(root, 'dist/runtime/assets/main.scss')),
    ]).toEqual(['/* compiled main.scss */', false]);
  });

  it('ships no Sass partial', async () => {
    const root = await tree({
      ...prepared,
      ...fakeSass,
      'src/runtime/assets/_vars.scss': '$c: red;',
      'src/runtime/assets/main.scss': 'a { b: c }',
    });
    await buildPrepared(root);
    expect(
      await pathExists(nodePath.join(root, 'dist/runtime/assets/_vars.scss')),
    ).toBe(false);
  });

  it("points a script's import of a runtime stylesheet at the compiled CSS", async () => {
    const root = await tree({
      ...prepared,
      ...fakeSass,
      'src/runtime/assets/main.scss': 'a { b: c }',
      'src/runtime/plugin.ts':
        'import "./assets/main.scss";\nexport const ok = true;\n',
    });
    await buildPrepared(root);
    expect(await built(root, 'plugin.js')).toContain('"./assets/main.css"');
  });

  it('declares a runtime .js file', async () => {
    const root = await tree({
      ...prepared,
      'src/runtime/utils/plain.js':
        'export function plain(a) {\n  return a;\n}\n',
    });
    await buildPrepared(root, true);
    expect(await built(root, 'utils/plain.d.ts')).toContain(
      'export function plain(a: any): any;',
    );
  });

  it('ships a hand-written declaration of a runtime .js file as written', async () => {
    const root = await tree({
      ...prepared,
      'src/runtime/utils/plain.js':
        'export function plain(a) {\n  return a;\n}\n',
      'src/runtime/utils/plain.d.ts':
        'export declare function plain(a: string): string;\n',
    });
    await buildPrepared(root, true);
    expect(await built(root, 'utils/plain.d.ts')).toBe(
      'export declare function plain(a: string): string;\n',
    );
  });

  it('fails when a runtime declaration cannot be emitted', async () => {
    const root = await tree({
      ...prepared,
      'src/runtime/make.ts':
        'export const make = () => class {\n  private secret = 1;\n};\n',
    });
    await expect(buildPrepared(root, true)).rejects.toThrow(
      CANNOT_EMIT_DECLARATIONS_PATTERN,
    );
  });

  it('leaves type errors to the type check', async () => {
    const root = await tree({
      ...prepared,
      'src/runtime/wrong.ts':
        'export const n: number = "one" as unknown as string;\n',
    });
    await buildPrepared(root, true);
    expect(await built(root, 'wrong.d.ts')).toContain(
      'export declare const n: number;',
    );
  });

  it('names nuxt/app instead of #app in the runtime declarations', async () => {
    const root = await tree({
      ...prepared,
      'src/runtime/app.ts':
        'import type { NuxtApp } from "#app";\nexport const version = (app: NuxtApp): string => app.version;\nexport type App = NuxtApp;\n',
    });
    await buildPrepared(root, true);
    expect(await built(root, 'app.d.ts')).toContain('from "nuxt/app"');
  });
});
