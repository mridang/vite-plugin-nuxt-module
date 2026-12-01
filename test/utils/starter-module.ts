import { mkdir, symlink } from 'node:fs/promises';
import nodePath from 'node:path';

import { fixture } from './fixture.js';

/** A module package of `files` that installs this package's own TypeScript, as the declaration steps type with it. */
export const tree = async (files: Record<string, string>): Promise<string> =>
  fixture(files, { link: ['typescript'] });

export const schemaInKit = 'node_modules/@nuxt/kit/node_modules/@nuxt/schema';

/**
 * A module shaped like the module starter: it depends on `@nuxt/kit` only, whose `defineNuxtModule()` returns
 * `@nuxt/schema`'s `NuxtModule`, installed where the module itself cannot resolve it (pnpm's layout).
 */
export const starterModule = {
  'package.json': JSON.stringify({
    name: 'starter-module',
    version: '1.0.0',
    type: 'module',
    dependencies: { '@nuxt/kit': '*' },
  }),
  'tsconfig.json': JSON.stringify({
    compilerOptions: {
      target: 'ESNext',
      module: 'ESNext',
      moduleResolution: 'Bundler',
      strict: true,
      skipLibCheck: true,
      types: [],
    },
    include: ['src'],
  }),
  'src/module.ts':
    'import { defineNuxtModule } from "@nuxt/kit";\n\nexport default defineNuxtModule({ meta: { name: "starter" }, defaults: { greeting: "hi" } });\n',
  'node_modules/@nuxt/kit/package.json': JSON.stringify({
    name: '@nuxt/kit',
    type: 'module',
    exports: { '.': { types: './index.d.ts', default: './index.mjs' } },
  }),
  'node_modules/@nuxt/kit/index.mjs':
    'export const defineNuxtModule = (d) => Object.assign(() => {}, { getMeta: () => d.meta });\n',
  'node_modules/@nuxt/kit/index.d.ts':
    'import type { NuxtModule } from "@nuxt/schema";\nexport declare function defineNuxtModule<T>(definition: { meta?: { name?: string }; defaults?: T }): NuxtModule<T>;\n',
  [`${schemaInKit}/package.json`]: JSON.stringify({
    name: '@nuxt/schema',
    types: './index.d.ts',
  }),
  [`${schemaInKit}/index.d.ts`]:
    'export interface NuxtModule<T> {\n  (options: T): void;\n  getMeta?: () => unknown;\n}\n',
};

/**
 * The same module laid out like pnpm: `@nuxt/kit` and `@nuxt/schema` live in `node_modules/.pnpm`, linked into the
 * module's `node_modules` and next to each other. The module resolves `@nuxt/schema` itself, but the declaration
 * program reaches it only through the link next to `@nuxt/kit`.
 */
export async function pnpmStarterModule(): Promise<string> {
  const kit = 'node_modules/.pnpm/@nuxt+kit@1/node_modules/@nuxt/kit';
  const schema = 'node_modules/.pnpm/@nuxt+schema@1/node_modules/@nuxt/schema';
  const root = await tree({
    ...Object.fromEntries(
      Object.entries(starterModule).filter(
        ([p]) => !p.startsWith('node_modules/'),
      ),
    ),
    [`${kit}/package.json`]:
      starterModule['node_modules/@nuxt/kit/package.json'],
    [`${kit}/index.mjs`]: starterModule['node_modules/@nuxt/kit/index.mjs'],
    [`${kit}/index.d.ts`]: starterModule['node_modules/@nuxt/kit/index.d.ts'],
    [`${schema}/package.json`]: starterModule[`${schemaInKit}/package.json`],
    [`${schema}/index.d.ts`]: starterModule[`${schemaInKit}/index.d.ts`],
  });
  const link = async (target: string, path: string) => {
    await mkdir(nodePath.dirname(nodePath.join(root, path)), {
      recursive: true,
    });
    await symlink(
      nodePath.join(root, target),
      nodePath.join(root, path),
      'dir',
    );
  };
  await link(kit, 'node_modules/@nuxt/kit');
  await link(schema, 'node_modules/@nuxt/schema');
  await link(
    schema,
    'node_modules/.pnpm/@nuxt+kit@1/node_modules/@nuxt/schema',
  );
  return root;
}
