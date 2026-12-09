import { describe, expect, it } from '@jest/globals';

import {
  buildFixture,
  FIXTURE_TSCONFIG,
  fixture,
  output,
} from './utils/fixture.js';

const GREETING_JSDOC = '/**\n* The config key of the module.\n*/';

const files = {
  'package.json': JSON.stringify({ name: 'mod', type: 'module' }),
  'tsconfig.lib.json': FIXTURE_TSCONFIG,
  'src/module.ts': [
    'import { tokenize } from "./lib/tokenize.js";',
    GREETING_JSDOC,
    'const greeting = () => "mod";',
    'export default Object.assign(tokenize, { getMeta: async () => ({ configKey: greeting() }) });',
    '',
  ].join('\n'),
  'src/lib/tokenize.js': [
    '/*! @license MIT */',
    '/**',
    ' * @typedef {import("./types.js").Chunk} Chunk',
    ' */',
    '/** @type {Chunk[]} */',
    'const chunks = [];',
    'export const tokenize = () => chunks.push(/* @__PURE__ */ String(1));',
    '',
  ].join('\n'),
  'src/lib/tokenize.d.ts': 'export declare const tokenize: () => number;\n',
};

describe('ViteConfig', () => {
  it('keeps the JSDoc comments of the code in a bundled entry, like @nuxt/module-builder 2', async () => {
    const root = await fixture(files);
    await buildFixture(root, { commonjs: true });
    expect([
      await output(root, 'dist/module.mjs'),
      await output(root, 'dist/module.cjs'),
    ]).toEqual([
      expect.stringContaining(GREETING_JSDOC),
      expect.stringContaining(GREETING_JSDOC),
    ]);
  }, 60_000);

  it('keeps the JSDoc comments of inlined code in a bundled entry, like @nuxt/module-builder 2', async () => {
    const root = await fixture(files);
    await buildFixture(root);
    expect(await output(root, 'dist/module.mjs')).toContain(
      '@typedef {import("./types.js").Chunk} Chunk',
    );
  }, 60_000);

  it('declares no type of a JSDoc @typedef of inlined code in the entry declaration', async () => {
    const root = await fixture(files);
    await buildFixture(root);
    expect(await output(root, 'dist/module.d.mts')).not.toContain('Chunk');
  }, 60_000);

  it('keeps the legal comments of inlined code in a bundled entry', async () => {
    const root = await fixture(files);
    await buildFixture(root);
    expect(await output(root, 'dist/module.mjs')).toContain('@license MIT');
  }, 60_000);

  it('keeps the pure annotations of inlined code in a bundled entry', async () => {
    const root = await fixture(files);
    await buildFixture(root);
    expect(await output(root, 'dist/module.mjs')).toContain('/* @__PURE__ */');
  }, 60_000);
});
