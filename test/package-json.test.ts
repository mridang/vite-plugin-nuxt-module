import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import nodePath from 'node:path';
import { describe, expect, it } from '@jest/globals';

import { PackageManifest } from '../src/package-json.js';

async function packageRoot(pkg: Record<string, unknown>): Promise<string> {
  const root = await mkdtemp(nodePath.join(tmpdir(), 'vite-package-json-'));
  await writeFile(nodePath.join(root, 'package.json'), JSON.stringify(pkg));
  return root;
}

describe('PackageManifest.read', () => {
  it("reads the package's manifest", async () => {
    const awaited1 = await PackageManifest.read(
      await packageRoot({ name: 'x' }),
    );
    expect(awaited1.name).toBe('x');
  });
});

describe('PackageManifest.isModule', () => {
  it.each([
    [{ type: 'module' }, true],
    [{ type: 'commonjs' }, false],
    [{}, false],
  ])('%j is a module package: %s', async (pkg, expected) => {
    const manifest = await PackageManifest.read(await packageRoot(pkg));
    expect(manifest.isModule).toBe(expected);
  });
});

describe('PackageManifest.names', () => {
  it.each([
    [
      {
        exports: {
          '.': { types: './dist/types.d.mts', import: './dist/module.mjs' },
        },
      },
      true,
    ],
    [{ types: 'dist/types.d.mts' }, true],
    [{ typesVersions: { '*': { '.': ['./dist/types.d.mts'] } } }, true],
    [{ exports: { '.': { types: './dist/index.d.mts' } } }, false],
    [{}, false],
  ])('%j names dist/types.d.mts: %s', async (pkg, expected) => {
    const root = await packageRoot(pkg);
    const manifest = await PackageManifest.read(root);
    expect(manifest.names(root, nodePath.join(root, 'dist/types.d.mts'))).toBe(
      expected,
    );
  });
});

describe('PackageManifest.declaredDependencies', () => {
  it('lists dependencies, peerDependencies and optionalDependencies but not devDependencies', async () => {
    const root = await packageRoot({
      dependencies: { a: '1' },
      peerDependencies: { b: '1' },
      optionalDependencies: { c: '1' },
      devDependencies: { d: '1' },
    });
    const manifest = await PackageManifest.read(root);
    expect(manifest.declaredDependencies()).toEqual(['a', 'b', 'c']);
  });
});
