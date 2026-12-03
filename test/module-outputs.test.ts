import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import nodePath from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { createLogger } from 'vite';
import { describe, expect, it } from '@jest/globals';

import { ChunkNames } from '../src/chunk-names.js';
import { ModuleOutputs } from '../src/module-outputs.js';
import { isRecord } from '../src/is-record.js';
import { PackageManifest } from '../src/package-json.js';
import { buildFixture, watchFixture, withTools } from './utils/fixture.js';
import { pathExists } from './utils/fs.js';
import { call, callAsync } from './utils/hooks.js';
import {
  pnpmStarterModule,
  starterModule,
  tree,
} from './utils/starter-module.js';
import type { Logger } from 'vite';

async function buildModule(root: string): Promise<void> {
  await buildFixture(root, { runtimeDir: false });
}

/** Waits until `done()` holds, or fails after `ms`. */
async function until(
  done: () => boolean | Promise<boolean>,
  ms = 45_000,
): Promise<void> {
  const deadline = Date.now() + ms;
  while (!(await done())) {
    if (Date.now() > deadline) {
      throw new Error('timed out');
    }
    await setTimeout(100);
  }
}

/** A silent logger that keeps the errors logged to it. */
function errorLogger(errors: string[]): Logger {
  const logger = createLogger('silent');
  return {
    ...logger,
    error: (message) => {
      errors.push(message);
    },
  };
}

describe('ModuleOutputs.writeCompatibleDeclarations', () => {
  it("copies each entry's .d.mts to a .d.ts", async () => {
    const root = await withTools({ name: 'mod' }, {});
    await mkdir(nodePath.join(root, 'dist'));
    await writeFile(nodePath.join(root, 'dist/module.d.mts'), 'export {};');
    await ModuleOutputs.writeCompatibleDeclarations(
      nodePath.join(root, 'dist'),
      ['module', 'missing'],
    );
    expect([
      await readFile(nodePath.join(root, 'dist/module.d.ts'), 'utf8'),
      await pathExists(nodePath.join(root, 'dist/missing.d.ts')),
    ]).toEqual(['export {};', false]);
  });
});

describe('ModuleOutputs.outputsPlugin', () => {
  it('writes nothing after a failed build', async () => {
    const root = await withTools({ name: 'mod' }, {});
    const plugin = new ModuleOutputs(() => ({
      root,
      sourceRoot: 'src',
      entry: { module: nodePath.join(root, 'src/module.ts') },
      runtimeExclude: [],
      external: [],
      bundle: [],
      extension: '.mjs',
      dts: true,
      compatible: false,
      eager: false,
      tsconfig: nodePath.join(root, 'tsconfig.json'),
      prepare: false,
      sourcemap: false,
      allowWarnings: [],
      typeCheck: 'strict',
      chunks: ChunkNames.forPackage('mod'),
    })).outputsPlugin();
    call(plugin.configResolved, {
      root,
      build: { outDir: 'dist' },
      plugins: [],
    });
    call(plugin.buildEnd, new Error('x'));
    await callAsync(plugin.closeBundle);
    expect(await pathExists(nodePath.join(root, 'dist/module.json'))).toBe(
      false,
    );
  });

  it('declares a module that depends on @nuxt/kit only', async () => {
    const root = await tree(starterModule);
    await buildModule(root);
    expect(
      await readFile(nodePath.join(root, 'dist/module.d.mts'), 'utf8'),
    ).toContain('import("@nuxt/schema").NuxtModule');
  }, 60_000);

  it('declares a module that depends on @nuxt/kit only when its tsconfig sets declaration', async () => {
    const parsed: unknown = JSON.parse(starterModule['tsconfig.json']);
    const tsconfig = isRecord(parsed) ? parsed : {};
    const compilerOptions = isRecord(tsconfig.compilerOptions)
      ? tsconfig.compilerOptions
      : {};
    const root = await tree({
      ...starterModule,
      'tsconfig.json': JSON.stringify({
        ...tsconfig,
        compilerOptions: { ...compilerOptions, declaration: true },
      }),
    });
    await buildModule(root);
    expect(
      await readFile(nodePath.join(root, 'dist/module.d.mts'), 'utf8'),
    ).toContain('import("@nuxt/schema").NuxtModule');
  }, 60_000);

  it('declares a module whose @nuxt/schema is linked in by pnpm', async () => {
    const root = await pnpmStarterModule();
    await buildModule(root);
    expect(
      await readFile(nodePath.join(root, 'dist/module.d.mts'), 'utf8'),
    ).toContain('import("@nuxt/schema").NuxtModule');
  }, 60_000);

  it('reports a type error under --watch and rebuilds once it is fixed', async () => {
    const root = await tree(starterModule);
    const errors: string[] = [];
    const module = nodePath.join(root, 'src/module.ts');
    const declaration = nodePath.join(root, 'dist/module.d.mts');
    const watcher = await watchFixture(
      root,
      { runtimeDir: false },
      { customLogger: errorLogger(errors) },
    );
    try {
      await until(async () => pathExists(declaration));
      await appendFile(module, 'export const broken: number = "nan";\n');
      await until(() => errors.length > 0);
      await writeFile(
        module,
        `${starterModule['src/module.ts']}export const fixed = 1;\n`,
      );
      await until(async () => {
        if (!(await pathExists(declaration))) {
          return false;
        }
        const text = await readFile(declaration, 'utf8');
        return text.includes('fixed');
      });
    } finally {
      await watcher.close();
    }
    expect(errors.join('\n')).toContain('TS2322');
  }, 120_000);

  it('writes a .d.ts copy of the types entry with dts.compatible', async () => {
    const root = await tree(starterModule);
    await buildFixture(root, { runtimeDir: false, dts: { compatible: true } });
    expect(await readFile(nodePath.join(root, 'dist/types.d.ts'), 'utf8')).toBe(
      await readFile(nodePath.join(root, 'dist/types.d.mts'), 'utf8'),
    );
  }, 60_000);

  it('writes no source maps by default', async () => {
    const root = await tree(starterModule);
    await buildModule(root);
    expect([
      await pathExists(nodePath.join(root, 'dist/module.mjs.map')),
      await pathExists(nodePath.join(root, 'dist/module.d.mts.map')),
    ]).toEqual([false, false]);
  }, 60_000);

  it.each([
    [
      { '.': { types: './dist/types.d.mts', import: './dist/module.mjs' } },
      true,
    ],
    [
      { '.': { types: './dist/module.d.mts', import: './dist/module.mjs' } },
      true,
    ],
    ['./dist/module.mjs', true],
  ])(
    'writes module.json and types.d.mts whatever the exports %j name',
    async (exportsMap, typesEntry) => {
      const pkg: unknown = JSON.parse(starterModule['package.json']);
      const root = await tree({
        ...starterModule,
        'package.json': JSON.stringify({
          ...(isRecord(pkg) ? pkg : {}),
          exports: exportsMap,
        }),
      });
      await buildModule(root);
      expect([
        PackageManifest.parse(
          await readFile(nodePath.join(root, 'dist/module.json'), 'utf8'),
        ).name,
        await pathExists(nodePath.join(root, 'dist/types.d.mts')),
      ]).toEqual(['starter', typesEntry]);
    },
    60_000,
  );
});
