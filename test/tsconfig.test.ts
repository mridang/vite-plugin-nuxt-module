import { mkdir, mkdtemp, realpath, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import nodePath from 'node:path';
import { describe, expect, it } from '@jest/globals';

import { PackageResolver } from '../src/resolve.js';
import { Tsconfig } from '../src/tsconfig.js';
import { fixture } from './utils/fixture.js';

describe('Tsconfig.parse', () => {
  it('applies the extends chain, with overrides on top', async () => {
    const root = await fixture({
      'package.json': '{}',
      'base.json': JSON.stringify({
        compilerOptions: { strict: true, jsx: 'preserve' },
      }),
      'tsconfig.json': JSON.stringify({
        extends: './base.json',
        compilerOptions: {},
      }),
    });
    const ts = await new PackageResolver(root).typescript();
    const { options } = new Tsconfig(
      nodePath.join(root, 'tsconfig.json'),
    ).parse(ts, { noEmit: true });
    expect([options.strict, options.jsx, options.noEmit]).toEqual([
      true,
      ts.JsxEmit.Preserve,
      true,
    ]);
  });

  it('fails on a tsconfig it cannot read, naming it', async () => {
    const root = await fixture({ 'package.json': '{}' });
    const tsconfig = nodePath.join(root, 'missing.json');
    const ts = await new PackageResolver(root).typescript();
    expect(() => new Tsconfig(tsconfig).parse(ts)).toThrow(
      `cannot read ${tsconfig}`,
    );
  });
});

describe('Tsconfig.absolutePaths', () => {
  it('resolves inherited paths against the tsconfig that declares them, and own ones against baseUrl', async () => {
    const root = await fixture({
      'package.json': '{}',
      'config/base.json': JSON.stringify({
        compilerOptions: { paths: { 'a/*': ['../a/*'] } },
      }),
      'tsconfig.json': JSON.stringify({ extends: './config/base.json' }),
      'tsconfig.own.json': JSON.stringify({
        compilerOptions: { baseUrl: './lib', paths: { 'b/*': ['b/*'] } },
      }),
    });
    const ts = await new PackageResolver(root).typescript();
    const paths = (name: string) => {
      const tsconfig = new Tsconfig(nodePath.join(root, name));
      return tsconfig.absolutePaths(tsconfig.parse(ts).options);
    };
    expect([paths('tsconfig.json'), paths('tsconfig.own.json')]).toEqual([
      { 'a/*': [nodePath.join(root, 'a/*')] },
      { 'b/*': [nodePath.join(root, 'lib/b/*')] },
    ]);
  });

  it('is empty without paths', () => {
    expect(new Tsconfig('/pkg/tsconfig.json').absolutePaths({})).toEqual({});
  });
});

describe('Tsconfig.projects', () => {
  it('gives each file the project of a solution tsconfig that includes it, as TypeScript does', async () => {
    const root = await fixture({
      'package.json': '{}',
      'tsconfig.json': JSON.stringify({
        files: [],
        references: [
          { path: './tsconfig.app.json' },
          { path: './tsconfig.server.json' },
        ],
      }),
      'tsconfig.app.json': JSON.stringify({ include: ['src/app'] }),
      'tsconfig.server.json': JSON.stringify({ include: ['src/server'] }),
      'src/app/a.ts': '',
      'src/app/C.vue': '',
      'src/server/s.ts': '',
      'src/module.ts': '',
    });
    const ts = await new PackageResolver(root).typescript();
    const file = (name: string) => nodePath.join(root, name);
    expect(
      new Tsconfig(file('tsconfig.json')).projects(ts, [
        file('src/app/a.ts'),
        file('src/server/s.ts'),
        file('src/app/C.vue'),
        file('src/module.ts'),
      ]),
    ).toEqual(
      new Map([
        [
          file('tsconfig.app.json'),
          [file('src/app/a.ts'), file('src/app/C.vue')],
        ],
        [file('tsconfig.server.json'), [file('src/server/s.ts')]],
        [file('tsconfig.json'), [file('src/module.ts')]],
      ]),
    );
  });

  it('keeps the files a tsconfig includes itself with it, before its references', async () => {
    const root = await fixture({
      'package.json': '{}',
      'tsconfig.json': JSON.stringify({
        include: ['src'],
        references: [{ path: './tsconfig.other.json' }],
      }),
      'tsconfig.other.json': JSON.stringify({ include: ['src'] }),
      'src/a.ts': '',
    });
    const ts = await new PackageResolver(root).typescript();
    expect(
      new Tsconfig(nodePath.join(root, 'tsconfig.json')).projects(ts, [
        nodePath.join(root, 'src/a.ts'),
      ]),
    ).toEqual(
      new Map([
        [
          nodePath.join(root, 'tsconfig.json'),
          [nodePath.join(root, 'src/a.ts')],
        ],
      ]),
    );
  });
});

describe('Tsconfig.overridden', () => {
  it("puts the overrides' paths over the tsconfig's own, made absolute", async () => {
    const root = await fixture({
      'package.json': '{}',
      'tsconfig.json': JSON.stringify({
        compilerOptions: { paths: { '~/*': ['./src/*'], a: ['./own'] } },
      }),
    });
    const ts = await new PackageResolver(root).typescript();
    expect(
      new Tsconfig(nodePath.join(root, 'tsconfig.json')).overridden(ts, {
        strict: true,
        paths: { a: ['/hoisted'] },
      }),
    ).toEqual({
      strict: true,
      paths: { '~/*': [nodePath.join(root, 'src/*')], a: ['/hoisted'] },
    });
  });

  it("adds a type package pnpm links into node_modules to the tsconfig's own types", async () => {
    const root = await fixture(
      {
        'package.json': '{}',
        'tsconfig.json': JSON.stringify({
          compilerOptions: {
            moduleResolution: 'bundler',
            module: 'ESNext',
            types: ['own'],
          },
        }),
        'node_modules/@types/own/index.d.ts': 'export {};\n',
        'node_modules/@nuxt/kit/package.json': JSON.stringify({
          name: '@nuxt/kit',
        }),
        'node_modules/.pnpm/@nuxt+schema@4.6.2/node_modules/@nuxt/schema/package.json':
          JSON.stringify({
            name: '@nuxt/schema',
            version: '4.6.2',
            types: 'index.d.ts',
          }),
        'node_modules/.pnpm/@nuxt+schema@4.6.2/node_modules/@nuxt/schema/index.d.ts':
          'export interface NuxtModule {}\n',
      },
      { link: ['typescript'] },
    );
    await symlink(
      nodePath.join(
        root,
        'node_modules/.pnpm/@nuxt+schema@4.6.2/node_modules/@nuxt/schema',
      ),
      nodePath.join(root, 'node_modules/@nuxt/schema'),
      'dir',
    );
    const ts = await new PackageResolver(root).typescript();
    expect(
      new Tsconfig(nodePath.join(root, 'tsconfig.json')).overridden(ts, {
        types: ['@nuxt/schema'],
      }).types,
    ).toEqual(['own', '@nuxt/schema']);
  });

  it('leaves out a type package the tsconfig cannot resolve, keeping its own types', async () => {
    const root = await fixture(
      {
        'package.json': '{}',
        'tsconfig.json': JSON.stringify({
          compilerOptions: {
            moduleResolution: 'node',
            typeRoots: ['./types'],
            ignoreDeprecations: '6.0',
          },
        }),
        'packages/nuxt/node_modules/@nuxt/schema/package.json': JSON.stringify({
          name: '@nuxt/schema',
          types: 'index.d.ts',
        }),
        'packages/nuxt/node_modules/@nuxt/schema/index.d.ts': 'export {};\n',
      },
      { link: ['typescript'] },
    );
    const ts = await new PackageResolver(root).typescript();
    expect(
      new Tsconfig(nodePath.join(root, 'tsconfig.json')).overridden(ts, {
        types: ['@nuxt/schema'],
      }),
    ).toEqual({ paths: {} });
  });
});

describe('Tsconfig.locate', () => {
  const tree = async (files: Record<string, string>): Promise<string> => {
    const dir = await realpath(
      await mkdtemp(nodePath.join(tmpdir(), 'nuxt-module-tsconfig-')),
    );
    for (const [name, text] of Object.entries(files)) {
      await mkdir(nodePath.join(dir, name, '..'), { recursive: true });
      await writeFile(nodePath.join(dir, name), text);
    }
    return dir;
  };

  it('prefers tsconfig.lib.json, then tsconfig.json', async () => {
    const withLibrary = await tree({
      'tsconfig.json': '{}',
      'tsconfig.lib.json': '{}',
    });
    const without = await tree({ 'tsconfig.json': '{}' });
    expect([
      await Tsconfig.locate(withLibrary),
      await Tsconfig.locate(without),
    ]).toEqual([
      nodePath.join(withLibrary, 'tsconfig.lib.json'),
      nodePath.join(without, 'tsconfig.json'),
    ]);
  });

  it('falls back to the nearest tsconfig.json above a monorepo package', async () => {
    const root = await tree({
      'tsconfig.json': '{}',
      'packages/x/package.json': '{}',
    });
    expect(await Tsconfig.locate(nodePath.join(root, 'packages/x'))).toBe(
      nodePath.join(root, 'tsconfig.json'),
    );
  });

  it('takes a named tsconfig as it is, without looking further', async () => {
    const root = await tree({ 'tsconfig.json': '{}' });
    expect(await Tsconfig.locate(root, 'tsconfig.build.json')).toBe(
      nodePath.join(root, 'tsconfig.build.json'),
    );
  });
});
