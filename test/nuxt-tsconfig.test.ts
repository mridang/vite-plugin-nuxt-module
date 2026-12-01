import nodePath from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from '@jest/globals';

import { TsconfigChain } from '../src/nuxt-tsconfig.js';
import { fixture } from './utils/fixture.js';

const CANNOT_READ_PATTERN = /cannot read/u;
const NUXI_PREPARE_PATTERN = /nuxi prepare/u;
const BASE_JSON_MISSING_PATTERN = /base\.json, which does not exist/u;
const BUILD_TSCONFIG_MISSING_PATTERN =
  /tsconfig\.build\.json, which does not exist/u;

/** A module root holding `files`, with TypeScript installed. */
const tree = async (files: Record<string, string>): Promise<string> =>
  fixture(files, { link: ['typescript'] });

describe('TsconfigChain.missing', () => {
  it('accepts a config whose relative extends exist', async () => {
    const root = await tree({
      'tsconfig.json': '{ "extends": "./base" }',
      'base.json': '{}',
    });
    expect(
      await TsconfigChain.missing(ts, nodePath.join(root, 'tsconfig.json')),
    ).toBeUndefined();
  });

  it('names the file `nuxt prepare` has not written yet', async () => {
    const root = await tree({
      'tsconfig.json': '{ "extends": "./.nuxt/tsconfig.json" }',
    });
    expect(
      await TsconfigChain.missing(ts, nodePath.join(root, 'tsconfig.json')),
    ).toBe(nodePath.join(root, '.nuxt/tsconfig.json'));
  });

  it('reads the generated tsconfig of a prepared module, whose paths hold `/*`', async () => {
    const root = await tree({
      'tsconfig.json': '{\n  // Nuxt\n  "extends": "./.nuxt/tsconfig.json"\n}',
      '.nuxt/tsconfig.json':
        '{ "compilerOptions": { "paths": { "~/*": ["../*"] } }, /* generated */ "include": ["../src"] }',
    });
    expect(
      await TsconfigChain.missing(ts, nodePath.join(root, 'tsconfig.json')),
    ).toBeUndefined();
  });

  it('reads a tsconfig that starts with a byte-order mark, as TypeScript does', async () => {
    const root = await tree({
      'tsconfig.json': '\uFEFF{ "extends": "./base" }',
      'base.json': '{}',
    });
    expect(
      await TsconfigChain.missing(ts, nodePath.join(root, 'tsconfig.json')),
    ).toBeUndefined();
  });

  it('names a file that cannot be read as a tsconfig', async () => {
    const root = await tree({ 'tsconfig.json': '{ "extends": ' });
    await expect(
      TsconfigChain.missing(ts, nodePath.join(root, 'tsconfig.json')),
    ).rejects.toThrow(CANNOT_READ_PATTERN);
  });
});

describe('TsconfigChain.effective', () => {
  it('uses a config whose chain is complete as it is', async () => {
    const root = await tree({ 'tsconfig.json': '{}', 'package.json': '{}' });
    expect(await new TsconfigChain(root, undefined).effective()).toBe(
      nodePath.join(root, 'tsconfig.json'),
    );
  });

  it('follows a tsconfig whose paths hold comment-like strings and trailing commas', async () => {
    const root = await tree({
      'tsconfig.json':
        '{ "compilerOptions": { "paths": { "@/*": ["./src/*"] }, }, "include": ["src/**/*.ts"], }',
      'package.json': '{}',
    });
    expect(await new TsconfigChain(root, undefined).effective()).toBe(
      nodePath.join(root, 'tsconfig.json'),
    );
  });

  it('fails on a chain `nuxt prepare` would complete, saying to run it', async () => {
    const root = await tree({
      'tsconfig.json': '{ "extends": "./.nuxt/tsconfig.json" }',
      'package.json': '{}',
    });
    await expect(
      new TsconfigChain(root, undefined).effective(),
    ).rejects.toThrow(NUXI_PREPARE_PATTERN);
  });

  it('fails on any other broken chain instead of guessing options', async () => {
    const root = await tree({
      'tsconfig.json': '{ "extends": "./base.json" }',
      'package.json': '{}',
    });
    await expect(
      new TsconfigChain(root, undefined).effective(),
    ).rejects.toThrow(BASE_JSON_MISSING_PATTERN);
  });
});

describe('TsconfigChain.optional', () => {
  it('needs no tsconfig for a module that writes no declarations', async () => {
    const root = await tree({ 'package.json': '{}' });
    expect(
      await new TsconfigChain(
        nodePath.join(root, 'x'),
        'tsconfig.build.json',
      ).optional(false),
    ).toBeUndefined();
  });

  it('fails without a tsconfig when one is required', async () => {
    const root = await tree({ 'package.json': '{}' });
    await expect(
      new TsconfigChain(root, 'tsconfig.build.json').optional(true),
    ).rejects.toThrow(BUILD_TSCONFIG_MISSING_PATTERN);
  });
});
