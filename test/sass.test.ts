import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from '@jest/globals';

import { SassCompiler } from '../src/sass.js';

const SASS_MISSING_PATTERN = /none of sass, sass-embedded is installed/u;

/** A package root with a fake Sass installed: `compile` reports the options it was called with. */
async function withSass(name: string, source: string): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'nuxt-module-sass-'));
  const dir = path.join(root, 'node_modules', name);
  await mkdir(dir, { recursive: true });
  await writeFile(
    path.join(dir, 'package.json'),
    JSON.stringify({ name, type: 'module', exports: './index.js' }),
  );
  await writeFile(path.join(dir, 'index.js'), source);
  return root;
}

const REPORTING = `export const compile = (file, o) => ({ css: file + " " + o.style + " " + o.loadPaths });
export const compileString = () => ({ css: "" });`;

describe('SassCompiler.sass', () => {
  it("uses the module's own sass", async () => {
    const root = await withSass('sass', REPORTING);
    const sass = await new SassCompiler(root).sass();
    expect(sass.compile('a.scss', {}).css).toContain('a.scss');
  });

  it('falls back to sass-embedded, and reads a default-exported API', async () => {
    const root = await withSass(
      'sass-embedded',
      `export default { compile: () => ({ css: "embedded" }), compileString: () => ({ css: "" }) };`,
    );
    const sass = await new SassCompiler(root).sass();
    expect(sass.compile('a.scss', {}).css).toBe('embedded');
  });

  it('fails naming both compilers when neither is installed', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'nuxt-module-sass-'));
    await expect(new SassCompiler(root).sass()).rejects.toThrow(
      SASS_MISSING_PATTERN,
    );
  });
});

describe('SassCompiler.compile', () => {
  it.each([
    [false, 'expanded'],
    [true, 'compressed'],
  ])(
    "compiles with minify %s as %s, resolving from the module's node_modules",
    async (minify, style) => {
      const root = await withSass('sass', REPORTING);
      expect(await new SassCompiler(root).compile('theme.scss', minify)).toBe(
        `theme.scss ${style} ${path.join(root, 'node_modules')}`,
      );
    },
  );
});
