import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import nodePath from 'node:path';
import { describe, expect, it } from '@jest/globals';

import { Matchers } from '../src/matchers.js';
import { OptionsResolver } from '../src/resolved-options.js';
import type { NuxtModuleOptions } from '../src/options.js';
import type { ResolvedOptions } from '../src/resolved-options.js';
import type { UserConfig } from 'vite';

const MODULE_MISSING_PATTERN =
  /no module to build: src\/module\.ts does not exist/u;
const RUNTIME_PLUGIN_PATTERN =
  /src\/runtime\/plugin\.ts lie in the runtime directory/u;
const TYPE_MODULE_PATTERN = /"type": "module"/u;
const MISSING_RUNTIME_DIRECTORY_PATTERN =
  /runtime directory src\/missing not found/u;

const DEFAULT_FILES = { 'src/module.ts': '' };
const DEFAULT_PACKAGE = {
  name: 'mod',
  type: 'module',
};

const UNKNOWN_TYPE_CHECK_PATTERN =
  /typeCheck loose is not one of strict, warn, off/u;

/** A module package: `src/module.ts` and an empty `src/runtime` unless `files` says otherwise. */
async function packageRoot(
  files: Record<string, string> = DEFAULT_FILES,
  pkg: Record<string, unknown> = DEFAULT_PACKAGE,
): Promise<string> {
  const root = await realpath(
    await mkdtemp(nodePath.join(tmpdir(), 'nuxt-module-options-')),
  );
  const all = {
    'package.json': JSON.stringify(pkg),
    'tsconfig.json': '{}',
    ...files,
  };
  for (const [path, content] of Object.entries(all)) {
    await mkdir(nodePath.dirname(nodePath.join(root, path)), {
      recursive: true,
    });
    await writeFile(nodePath.join(root, path), content);
  }
  if ('src/module.ts' in files) {
    await mkdir(nodePath.join(root, 'src/runtime'), { recursive: true });
  }
  return root;
}

const resolveOptions = async (
  options: NuxtModuleOptions,
  root: string,
  vite?: Pick<UserConfig, 'build'>,
): Promise<ResolvedOptions> =>
  new OptionsResolver(options, root, vite).resolve();

describe('OptionsResolver', () => {
  it('builds the module and its per-file runtime by default', async () => {
    const root = await packageRoot();
    const o = await resolveOptions({}, root);
    expect([o.entry, o.runtimeDir, o.extension, o.dts, o.sourcemap]).toEqual([
      { module: nodePath.join(root, 'src/module.ts') },
      nodePath.join(root, 'src/runtime'),
      '.mjs',
      true,
      false,
    ]);
  });

  it('bundles extra entries next to the module', async () => {
    const root = await packageRoot();
    const awaited1 = await resolveOptions(
      { entry: { server: 'src/server.ts' } },
      root,
    );
    expect(awaited1.entry).toEqual({
      module: nodePath.join(root, 'src/module.ts'),
      server: nodePath.join(root, 'src/server.ts'),
    });
  });

  it('names listed entries after their files', async () => {
    const root = await packageRoot();
    const awaited2 = await resolveOptions(
      { entry: ['src/utils/headers.ts'] },
      root,
    );
    expect(awaited2.entry).toEqual({
      module: nodePath.join(root, 'src/module.ts'),
      headers: nodePath.join(root, 'src/utils/headers.ts'),
    });
  });

  it('builds a module file that is not src/module.ts', async () => {
    const root = await packageRoot({ 'src/nuxt.ts': '' });
    const awaited3 = await resolveOptions({ module: 'src/nuxt.ts' }, root);
    expect(awaited3.entry).toEqual({
      module: nodePath.join(root, 'src/nuxt.ts'),
    });
  });

  it('fails without a module file to build', async () => {
    const root = await packageRoot({});
    await expect(resolveOptions({}, root)).rejects.toThrow(
      MODULE_MISSING_PATTERN,
    );
  });

  it('refuses an entry inside the runtime directory, which is built file by file', async () => {
    const root = await packageRoot();
    await expect(
      resolveOptions(
        { entry: { 'runtime/plugin': 'src/runtime/plugin.ts' } },
        root,
      ),
    ).rejects.toThrow(RUNTIME_PLUGIN_PATTERN);
  });

  it.each([['.cjs'], ['.jsx']])(
    'refuses the extension %s, which Node cannot import as ESM',
    async (extension) => {
      const root = await packageRoot();
      await expect(
        resolveOptions(
          // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- the extension is one the option type forbids on purpose, to prove the check refuses it at runtime
          { extension: extension as '.mjs' },
          root,
        ),
      ).rejects.toThrow(`extension ${extension} is not one of .mjs, .js`);
    },
  );

  it('refuses the extension .js in a package that is not an ES module package', async () => {
    const root = await packageRoot(undefined, {
      name: 'mod',
      type: 'commonjs',
    });
    await expect(resolveOptions({ extension: '.js' }, root)).rejects.toThrow(
      TYPE_MODULE_PATTERN,
    );
  });

  it('accepts the extension .js in an ES module package', async () => {
    const awaited4 = await resolveOptions(
      { extension: '.js' },
      await packageRoot(),
    );
    expect(awaited4.extension).toBe('.js');
  });

  it('refuses a runtime directory that does not exist', async () => {
    const root = await packageRoot();
    await expect(
      resolveOptions({ runtimeDir: 'src/missing' }, root),
    ).rejects.toThrow(MISSING_RUNTIME_DIRECTORY_PATTERN);
  });

  it('has no runtime for a module without one', async () => {
    const awaited5 = await resolveOptions(
      { runtimeDir: false },
      await packageRoot(),
    );
    expect(awaited5.runtimeDir).toBeUndefined();
  });

  it('has no runtime when the default directory does not exist', async () => {
    const root = await packageRoot();
    await rm(nodePath.join(root, 'src/runtime'), { recursive: true });
    const awaited6 = await resolveOptions({}, root);
    expect(awaited6.runtimeDir).toBeUndefined();
  });

  it('writes no source maps unless asked, like @nuxt/module-builder', async () => {
    const awaited7 = await resolveOptions({}, await packageRoot());
    expect(awaited7.sourcemap).toBe(false);
  });

  it.each([
    [{ sourcemap: true }, {}, true],
    [{}, { build: { sourcemap: true } }, true],
    [{ sourcemap: false }, { build: { sourcemap: true } }, false],
  ])(
    'decides source maps for %j under the Vite config %j: %s',
    async (options, vite, expected) => {
      const awaited8 = await resolveOptions(options, await packageRoot(), vite);
      expect(awaited8.sourcemap).toBe(expected);
    },
  );

  it.each([
    ['#app'],
    ['nuxt/kit'],
    ['@nuxt/kit'],
    ['h3'],
    ['vue'],
    ['node:fs'],
  ])('leaves %s to the app', async (id) => {
    const awaited9 = await resolveOptions({}, await packageRoot());
    expect(new Matchers(awaited9.external).matches(id)).toBe(true);
  });

  it('leaves a declared dependency and an extra external alone, and inlines the rest', async () => {
    const root = await packageRoot(
      { 'src/module.ts': '' },
      { name: 'mod', type: 'module', dependencies: { dep: '1' } },
    );
    const { external } = await resolveOptions({ external: ['extra'] }, root);
    expect([
      new Matchers(external).matches('dep'),
      new Matchers(external).matches('extra'),
      new Matchers(external).matches('other'),
    ]).toEqual([true, true, false]);
  });

  it('reads dts options', async () => {
    const o = await resolveOptions(
      { dts: { compatible: true, eager: true } },
      await packageRoot(),
    );
    expect([o.dts, o.compatible, o.eager]).toEqual([true, true, true]);
  });

  it('type-checks strictly by default', async () => {
    const o = await resolveOptions({}, await packageRoot());
    expect(o.typeCheck).toBe('strict');
  });

  it('reads a relaxed type check', async () => {
    const o = await resolveOptions({ typeCheck: 'warn' }, await packageRoot());
    expect(o.typeCheck).toBe('warn');
  });

  it('refuses a type-check mode it does not know', async () => {
    await expect(
      resolveOptions(
        // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- a mode the type rules out, as a JavaScript config could pass it
        { typeCheck: 'loose' as unknown as 'warn' },
        await packageRoot(),
      ),
    ).rejects.toThrow(UNKNOWN_TYPE_CHECK_PATTERN);
  });

  it('turns declarations off', async () => {
    const o = await resolveOptions({ dts: false }, await packageRoot());
    expect([o.dts, o.compatible, o.eager]).toEqual([false, false, false]);
  });

  it.each([
    [{}, false],
    [{ commonjs: true }, true],
  ])('writes CommonJS with %j: %s', async (options, expected) => {
    const o = await resolveOptions(options, await packageRoot());
    expect(o.commonjs).toBe(expected);
  });

  it('tolerates the warning a CommonJS build of mixed exports raises', async () => {
    const o = await resolveOptions({ commonjs: true }, await packageRoot());
    expect(o.allowWarnings).toContain('MIXED_EXPORTS');
  });
});

describe('OptionsResolver CommonJS entries', () => {
  it('writes CommonJS only for the entries the exports map requires', async () => {
    const root = await packageRoot(
      { 'src/module.ts': '', 'src/index.ts': '' },
      {
        name: 'mod',
        exports: {
          '.': { require: './dist/module.cjs' },
          './index': './dist/index.mjs',
        },
      },
    );
    const o = await resolveOptions(
      { commonjs: true, entry: ['src/index.ts'] },
      root,
    );
    expect(o.commonjsEntries).toEqual(['module']);
  });

  it('writes no CommonJS entry without the commonjs option', async () => {
    const root = await packageRoot(
      { 'src/module.ts': '' },
      { name: 'mod', exports: { '.': { require: './dist/module.cjs' } } },
    );
    const o = await resolveOptions({}, root);
    expect(o.commonjsEntries).toEqual([]);
  });
});
