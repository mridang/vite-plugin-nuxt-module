import { execFile } from 'node:child_process';
import { readFile, realpath, rm, utimes, writeFile } from 'node:fs/promises';
import nodePath from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';

import { walk } from '../src/walk.js';
import { PACKAGE_ROOT } from './contract/paths.js';
import { referencesModule } from './utils/references-module.js';
import { fixture } from './utils/fixture.js';
import { modifiedAt, pathExists } from './utils/fs.js';

const exec = promisify(execFile);

/** Where this run builds the package: inside it, so the build resolves its `node_modules`. */
const BUILD = nodePath.join(PACKAGE_ROOT, '.out', `cli-build-${process.pid}`);
const CLI = nodePath.join(BUILD, 'cli.js');
const MODULE_BUILD = nodePath.join(
  PACKAGE_ROOT,
  'node_modules/.bin/nuxt-module-build',
);

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gu;
const NO_CONFIG_PATTERN = /no Vite config found/u;
const USAGE_PATTERN = /^Usage: nuxt-module-prepare/u;

beforeAll(async () => {
  await exec(
    nodePath.join(PACKAGE_ROOT, 'node_modules/.bin/tsc'),
    [
      '--project',
      nodePath.join(PACKAGE_ROOT, 'tsconfig.json'),
      '--outDir',
      BUILD,
      '--declaration',
      'false',
      '--sourceMap',
      'false',
    ],
    { cwd: PACKAGE_ROOT },
  );
}, 120_000);

afterAll(async () => {
  await rm(BUILD, { recursive: true, force: true });
});

/** A module of the version 2 layout whose Vite config lists `nuxtModule()`. */
async function module2(): Promise<string> {
  const root = await referencesModule();
  await writeFile(
    nodePath.join(root, 'vite.config.mjs'),
    `import { nuxtModule } from ${JSON.stringify(pathToFileURL(nodePath.join(BUILD, 'index.js')).href)};\nexport default { plugins: [nuxtModule({ entry: { server: 'src/server.ts' } })] };\n`,
  );
  return root;
}

/** `nuxt-module-prepare` in `cwd`. */
async function prepare(cwd: string, args: string[] = []): Promise<string> {
  const { stdout } = await exec(process.execPath, [CLI, ...args], {
    cwd,
    env: { ...process.env, NUXT_TELEMETRY_DISABLED: '1' },
  });
  return stdout;
}

/** What `.nuxt` holds, with the module's absolute path and Nuxt's random build ids taken out. */
async function written(root: string): Promise<Record<string, string>> {
  const real = await realpath(root);
  const directory = nodePath.join(root, '.nuxt');
  const files = await walk(directory);
  return Object.fromEntries(
    await Promise.all(
      files.map(async (file): Promise<[string, string]> => {
        const text = await readFile(nodePath.join(directory, file), 'utf8');
        return [
          file,
          text
            .replaceAll(real, '<root>')
            .replaceAll(root, '<root>')
            .replaceAll(UUID, '<id>'),
        ];
      }),
    ),
  );
}

describe('nuxt-module-prepare', () => {
  it('writes what nuxt-module-build prepare writes', async () => {
    const ours = await module2();
    const theirs = await referencesModule();
    await prepare(ours);
    await exec(MODULE_BUILD, ['prepare'], {
      cwd: theirs,
      env: { ...process.env, NUXT_TELEMETRY_DISABLED: '1' },
    });
    expect(await written(ours)).toEqual(await written(theirs));
  }, 240_000);

  it('builds nothing and stubs nothing in the version 2 layout', async () => {
    const root = await module2();
    await prepare(root);
    expect([
      await pathExists(nodePath.join(root, 'dist')),
      await pathExists(nodePath.join(root, '.nuxt/nuxt.module.d.ts')),
    ]).toEqual([false, true]);
  }, 240_000);

  it('can run twice, leaving what it wrote the same text to as it was', async () => {
    const root = await module2();
    await prepare(root);
    const files = [
      '.nuxt/tsconfig.json',
      '.nuxt/nuxt.module.d.ts',
      '.nuxt/tsconfig.app.json',
    ];
    await Promise.all(
      files.map(async (file) =>
        utimes(nodePath.join(root, file), 1_000_000_000, 1_000_000_000),
      ),
    );
    const before = await written(root);
    await prepare(root);
    expect([
      await written(root),
      await Promise.all(
        files.map(async (file) => modifiedAt(nodePath.join(root, file))),
      ),
    ]).toEqual([before, files.map(() => 1_000_000_000_000)]);
  }, 240_000);

  it('prepares the module in a directory it is given', async () => {
    const root = await module2();
    const elsewhere = await fixture({ 'package.json': '{}' });
    await prepare(elsewhere, [root]);
    expect(
      await pathExists(nodePath.join(root, '.nuxt/nuxt.module.d.ts')),
    ).toBe(true);
  }, 240_000);

  it('fails with a message and a non-zero exit code without a Vite config', async () => {
    const root = await fixture({ 'package.json': '{}' });
    await expect(prepare(root)).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringMatching(NO_CONFIG_PATTERN),
    });
  }, 60_000);

  it('prints how to use it', async () => {
    const root = await fixture({ 'package.json': '{}' });
    expect(await prepare(root, ['--help'])).toMatch(USAGE_PATTERN);
  }, 60_000);
});
