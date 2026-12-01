import { mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import nodePath from 'node:path';
import ts from 'typescript';
import { describe, expect, it, jest } from '@jest/globals';

import { PackageResolver } from '../src/resolve.js';

const MISSING_TOOL_PATTERN = /cannot find package missing-tool/u;

async function tree(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(nodePath.join(tmpdir(), 'vite-resolve-'));
  for (const [path, content] of Object.entries(files)) {
    await mkdir(nodePath.dirname(nodePath.join(root, path)), {
      recursive: true,
    });
    await writeFile(nodePath.join(root, path), content);
  }
  return root;
}

/** A package root with one ESM-only tool installed whose manifest has `exports`. */
async function esmTool(
  exports: unknown,
  files: Record<string, string>,
): Promise<string> {
  return tree({
    'package.json': '{}',
    'node_modules/esm-tool/package.json': JSON.stringify({
      name: 'esm-tool',
      type: 'module',
      exports,
    }),
    ...Object.fromEntries(
      Object.entries(files).map(([f, c]) => [`node_modules/esm-tool/${f}`, c]),
    ),
  });
}

describe('PackageResolver.import', () => {
  it('imports the copy the package itself has installed', async () => {
    const root = await tree({
      'package.json': '{}',
      'node_modules/tool/package.json': JSON.stringify({
        name: 'tool',
        main: 'index.cjs',
      }),
      'node_modules/tool/index.cjs': "exports.version = 'local';",
    });
    const tool = await new PackageResolver(root).import<{ version: string }>(
      'tool',
    );
    expect(tool.version).toBe('local');
  });

  it('reads the import target of an ESM-only package from its exports map', async () => {
    const root = await esmTool(
      { './sub': { import: './sub.js' }, './package.json': './package.json' },
      { 'sub.js': "export const kind = 'esm';" },
    );
    const sub = await new PackageResolver(root).import<{ kind: string }>(
      'esm-tool/sub',
    );
    expect(sub.kind).toBe('esm');
  });

  it('imports an ESM-only package that does not export its package.json', async () => {
    const root = await esmTool(
      { '.': { import: './i.js' } },
      { 'i.js': "export const kind = 'esm';" },
    );
    const tool = await new PackageResolver(root).import<{ kind: string }>(
      'esm-tool',
    );
    expect(tool.kind).toBe('esm');
  });

  it('imports an ESM-only package whose exports use condition sugar', async () => {
    const root = await esmTool(
      { types: './i.d.ts', import: './i.js' },
      { 'i.js': "export const kind = 'sugar';" },
    );
    const tool = await new PackageResolver(root).import<{ kind: string }>(
      'esm-tool',
    );
    expect(tool.kind).toBe('sugar');
  });

  it('fails for a package that is not installed', async () => {
    await expect(
      new PackageResolver(await tree({ 'package.json': '{}' })).import(
        'missing-tool',
      ),
    ).rejects.toThrow(MISSING_TOOL_PATTERN);
  });
});

describe('PackageResolver.realDirectory', () => {
  it('finds a package whose exports map hides its package.json', async () => {
    const root = await tree({
      'package.json': '{}',
      'node_modules/hidden/package.json': JSON.stringify({
        exports: { '.': './index.js' },
      }),
    });
    expect(await new PackageResolver(root).realDirectory('hidden')).toBe(
      await realpath(nodePath.join(root, 'node_modules/hidden')),
    );
  });

  it('returns undefined for a package that is not installed', async () => {
    expect(
      await new PackageResolver(
        await tree({ 'package.json': '{}' }),
      ).realDirectory('missing-tool'),
    ).toBeUndefined();
  });
});

describe('PackageResolver.find', () => {
  it('returns undefined for a package that is not installed', async () => {
    expect(
      await new PackageResolver(await tree({ 'package.json': '{}' })).find(
        'missing-tool',
      ),
    ).toBeUndefined();
  });

  it('finds the package.json of a package that does not export it', async () => {
    const root = await esmTool({ import: './i.js' }, {});
    expect(await new PackageResolver(root).find('esm-tool/package.json')).toBe(
      nodePath.join(root, 'node_modules/esm-tool/package.json'),
    );
  });
});

describe('PackageResolver.directory', () => {
  it('finds a package in a node_modules above the root, never through NODE_PATH', async () => {
    const root = await tree({
      'node_modules/up-tool/package.json': '{}',
      'pkg/package.json': '{}',
    });
    const replaced = jest.replaceProperty(process, 'env', {
      ...process.env,
      NODE_PATH: nodePath.join(root, 'elsewhere'),
    });
    try {
      expect([
        await new PackageResolver(nodePath.join(root, 'pkg')).directory(
          'up-tool',
        ),
        await new PackageResolver(nodePath.join(root, 'pkg')).directory(
          'missing-tool',
        ),
      ]).toEqual([nodePath.join(root, 'node_modules/up-tool'), undefined]);
    } finally {
      replaced.restore();
    }
  });
});

describe('PackageResolver.anyTypeScript', () => {
  it("falls back to this package's TypeScript for a package without its own", async () => {
    const fallback = await new PackageResolver(
      await tree({ 'package.json': '{}' }),
    ).anyTypeScript();
    expect(fallback.version).toBe(ts.version);
  });

  it("loads the package's own TypeScript when it has one", async () => {
    const root = await tree({
      'package.json': '{}',
      'node_modules/typescript/package.json': JSON.stringify({
        name: 'typescript',
        main: './ts.js',
      }),
      'node_modules/typescript/ts.js':
        'module.exports = { version: "0.0.0-own" };',
    });
    const own = await new PackageResolver(root).anyTypeScript();
    expect(own.version).toBe('0.0.0-own');
  });
});
