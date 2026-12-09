import { fixture } from './fixture.js';

/** A module tsconfig laid out as `@nuxt/module-builder` 2 documents it. */
export const REFERENCES_TSCONFIG = JSON.stringify({
  files: [],
  references: [
    { path: './.nuxt/tsconfig.node.json' },
    { path: './.nuxt/tsconfig.app.json' },
    { path: './.nuxt/tsconfig.server.json' },
    { path: './.nuxt/tsconfig.shared.json' },
  ],
  exclude: ['dist'],
});

/** A module of the module-builder 2 layout on the real Nuxt this package installs. */
export async function referencesModule(): Promise<string> {
  return fixture({
    'package.json': JSON.stringify({
      name: 'references-module',
      type: 'module',
      exports: {
        '.': { types: './dist/types.d.mts', import: './dist/module.mjs' },
        './server': {
          types: './dist/server.d.mts',
          import: './dist/server.mjs',
        },
      },
    }),
    'tsconfig.json': REFERENCES_TSCONFIG,
    'src/module.ts': [
      'import { addServerHandler, createResolver, defineNuxtModule } from "@nuxt/kit";',
      '',
      'export interface ModuleOptions {',
      '  greeting?: string;',
      '}',
      '',
      'export default defineNuxtModule<ModuleOptions>({',
      '  meta: { name: "references-module" },',
      '  setup() {',
      '    const { resolve } = createResolver(import.meta.url);',
      '    addServerHandler({ handler: resolve("./runtime/server/handler") });',
      '  },',
      '});',
      '',
    ].join('\n'),
    'src/server.ts':
      // eslint-disable-next-line no-template-curly-in-string -- source text of a fixture module, not a template of this file
      'export const greet = (name: string): string => `hi ${name}`;\n',
    'src/runtime/server/handler.ts':
      'import { defineEventHandler } from "h3";\nimport { useRuntimeConfig } from "#imports";\n\nexport default defineEventHandler(() => useRuntimeConfig().public);\n',
  });
}
