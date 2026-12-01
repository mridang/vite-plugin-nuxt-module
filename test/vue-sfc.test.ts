import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import nodePath from 'node:path';
import { afterEach, describe, expect, it } from '@jest/globals';

import { SfcTransformer } from '../src/vue-sfc.js';

const INSTALL_TRANSFORMER_PATTERN = /install vue-sfc-transformer/u;

const directories: string[] = [];
async function tree(files: Record<string, string>): Promise<string> {
  const root = await realpath(
    await mkdtemp(nodePath.join(tmpdir(), 'nuxt-plugin-test-')),
  );
  directories.push(root);
  for (const [path, content] of Object.entries(files)) {
    await mkdir(nodePath.dirname(nodePath.join(root, path)), {
      recursive: true,
    });
    await writeFile(nodePath.join(root, path), content);
  }
  return root;
}
afterEach(async () => {
  for (const d of directories.splice(0)) {
    await rm(d, { recursive: true, force: true });
  }
});

/** A fake `vue-sfc-transformer` at `dir` whose loader names where it was installed. */
function transformer(dir: string, name: string) {
  return {
    [`${dir}/package.json`]: JSON.stringify({
      name: 'vue-sfc-transformer',
      type: 'module',
      exports: { './mkdist': './mkdist.mjs' },
    }),
    [`${dir}/mkdist.mjs`]: `export const vueLoader = ${JSON.stringify(name)};`,
  };
}

describe('SfcTransformer.dependencyChain', () => {
  it("follows each package from the previous one's install directory", async () => {
    const root = await tree({
      'package.json': '{}',
      'node_modules/builder/package.json': '{}',
      'node_modules/builder/node_modules/inner/package.json': '{}',
    });
    expect(
      await SfcTransformer.dependencyChain(root, ['builder', 'inner']),
    ).toEqual([
      root,
      nodePath.join(root, 'node_modules/builder'),
      nodePath.join(root, 'node_modules/builder/node_modules/inner'),
    ]);
  });

  it('finds a later package the module installs itself when an earlier one is missing', async () => {
    const root = await tree({
      'package.json': '{}',
      'node_modules/inner/package.json': '{}',
    });
    expect(
      await SfcTransformer.dependencyChain(root, ['missing', 'inner']),
    ).toEqual([root, nodePath.join(root, 'node_modules/inner')]);
  });
});

describe('SfcTransformer.loader', () => {
  it('fails naming vue-sfc-transformer when the module does not install it', async () => {
    const root = await tree({ 'package.json': '{}' });
    await expect(new SfcTransformer(root).loader()).rejects.toThrow(
      INSTALL_TRANSFORMER_PATTERN,
    );
  });

  it("prefers the module's own vue-sfc-transformer over the builder's", async () => {
    const root = await tree({
      'package.json': '{}',
      ...transformer('node_modules/vue-sfc-transformer', 'own'),
      'node_modules/@nuxt/module-builder/package.json': '{}',
      ...transformer(
        'node_modules/@nuxt/module-builder/node_modules/vue-sfc-transformer',
        'mb',
      ),
    });
    const loaded = await new SfcTransformer(root).loader();
    expect(loaded).toHaveProperty('vueLoader', 'own');
  });

  it('falls back to the copy nuxt-module-build reaches through its own dependencies', async () => {
    const root = await tree({
      'package.json': '{}',
      'node_modules/@nuxt/module-builder/package.json': '{}',
      'node_modules/@nuxt/module-builder/node_modules/unbuild/package.json':
        '{}',
      'node_modules/@nuxt/module-builder/node_modules/unbuild/node_modules/mkdist/package.json':
        '{}',
      ...transformer(
        'node_modules/@nuxt/module-builder/node_modules/unbuild/node_modules/mkdist/node_modules/vue-sfc-transformer',
        'mkdist',
      ),
    });
    const loaded = await new SfcTransformer(root).loader();
    expect(loaded).toHaveProperty('vueLoader', 'mkdist');
  });
});
