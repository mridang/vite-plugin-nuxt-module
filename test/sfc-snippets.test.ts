import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import nodePath from 'node:path';
import { afterEach, describe, expect, it } from '@jest/globals';

import { SfcSnippets } from '../src/sfc-snippets.js';

const INDENTED_COMMENT_PATTERN = /^\/\* indented /u;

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

/** A fake Sass that reports the options it compiled with. */
const fakeSass = {
  'node_modules/sass/package.json': JSON.stringify({
    name: 'sass',
    type: 'module',
    exports: { '.': './index.mjs' },
  }),
  'node_modules/sass/index.mjs':
    // eslint-disable-next-line no-template-curly-in-string -- source text of a fixture module, not a template of this file
    "export const compile = () => ({ css: '' });\nexport const compileString = (source, o) => ({ css: `/* ${o.syntax} ${o.url} */ ${source}` });\n",
};

describe('SfcSnippets.loader', () => {
  it('strips TypeScript from a template expression snippet', async () => {
    const outs = await new SfcSnippets(
      await tree({ 'package.json': '{}' }),
    ).loader()({
      extension: '.ts',
      getContents: () =>
        "($attrs['data-slot'] as string | undefined) ?? 'root'",
    });
    const out = outs.at(0);
    expect(out?.contents).not.toContain(' as string');
  });

  it('returns JS the template loader accepts', async () => {
    const outs = await new SfcSnippets(
      await tree({ 'package.json': '{}' }),
    ).loader()({
      extension: '.ts',
      getContents: () => 'x!',
    });
    const out = outs.at(0);
    expect(out?.extension).toBe('.mjs');
  });

  it("compiles a Sass style block to CSS with the module's own Sass", async () => {
    const root = await tree({ 'package.json': '{}', ...fakeSass });
    const outs = await new SfcSnippets(root).loader()({
      extension: '.scss',
      srcPath: nodePath.join(root, 'src/runtime/C.vue.scss'),
      getContents: () => 'a { b: c }',
    });
    const out = outs.at(0);
    const scssUrl = new URL(
      `file://${nodePath.join(root, 'src/runtime/C.vue.scss')}`,
    ).href;
    expect(out).toEqual({
      contents: `/* scss ${scssUrl} */ a { b: c }`,
      extension: '.css',
    });
  });

  it('compiles an indented-syntax style block as such', async () => {
    const root = await tree({ 'package.json': '{}', ...fakeSass });
    const outs = await new SfcSnippets(root).loader()({
      extension: '.sass',
      getContents: () => 'a\n  b: c',
    });
    const out = outs.at(0);
    expect(out?.contents).toMatch(INDENTED_COMMENT_PATTERN);
  });

  it('leaves plain CSS style blocks to the consuming app', async () => {
    const root = await tree({ 'package.json': '{}' });
    expect(
      await new SfcSnippets(root).loader()({
        extension: '.css',
        getContents: () => 'a{}',
      }),
    ).toEqual([]);
  });
});
