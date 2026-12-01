import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import nodePath from 'node:path';
import { afterEach, describe, expect, it } from '@jest/globals';

import { SourceFile } from '../src/source-files.js';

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

const layout = {
  'src/module.ts': '',
  'src/utils/headers.ts': '',
  'src/other.ts': '',
  'src/runtime/plugins/a.ts': '',
  'src/runtime/shared/b.ts': '',
  'src/runtime/components/C.vue': '',
};

describe('SourceFile.outName', () => {
  it.each([
    ['plugin.ts', 'plugin.js'],
    ['c.tsx', 'c.js'],
    ['m.mts', 'm.mjs'],
    ['types.d.ts', 'types.d.ts'],
    ['C.vue', 'C.vue'],
    ['assets/main.scss', 'assets/main.css'],
    ['assets/legacy.sass', 'assets/legacy.css'],
  ])('writes %s as %s', (file, expected) => {
    expect(new SourceFile(file).outName).toBe(expected);
  });
});

describe('SourceFile.source', () => {
  it.each([
    ['src/runtime/shared/b', 'src/runtime/shared/b.ts'],
    ['src/runtime/shared/b.js', 'src/runtime/shared/b.ts'],
    ['src/runtime/components/C.vue', 'src/runtime/components/C.vue'],
    ['src/runtime/missing', undefined],
  ])('finds the source of %s', async (target, expected) => {
    const root = await tree(layout);
    expect(await new SourceFile(nodePath.join(root, target)).source()).toBe(
      expected && nodePath.join(root, expected),
    );
  });
});
