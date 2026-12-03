import { describe, expect, it } from '@jest/globals';

import { DeclarationEmit } from '../src/declaration-emit.js';

describe('DeclarationEmit.fileOf', () => {
  it.each([
    ['/m/runtime/a.ts', '/m/runtime/a.d.ts'],
    ['/m/runtime/a.tsx', '/m/runtime/a.d.ts'],
    ['/m/runtime/a.mts', '/m/runtime/a.d.mts'],
    ['/m/runtime/a.cjs', '/m/runtime/a.d.cts'],
    ['/m/runtime/a.js', '/m/runtime/a.d.ts'],
    ['/m/runtime/C.vue', '/m/runtime/C.vue.d.ts'],
  ])('names the declaration of %s %s', (file, declaration) => {
    expect(DeclarationEmit.fileOf(file)).toBe(declaration);
  });
});

describe('DeclarationEmit.nuxtAppAliases', () => {
  it('names #app and its subpaths nuxt/app, in imports and import types', async () => {
    expect(
      await DeclarationEmit.nuxtAppAliases(
        'import { a } from "#app";\nimport type { b } from \'#app/composables\';\ntype C = import("#app/nuxt").C;\nimport { d } from "#imports";\n',
      ),
    ).toBe(
      'import { a } from "nuxt/app";\nimport type { b } from \'nuxt/app\';\ntype C = import("nuxt/app").C;\nimport { d } from "#imports";\n',
    );
  });
});

describe('DeclarationEmit.compilerOptions', () => {
  it("emits declarations only, in memory, with the module's own options otherwise", () => {
    const options = DeclarationEmit.compilerOptions({
      strict: true,
      outDir: 'dist',
      rootDir: 'src',
      declarationDir: 'types',
      composite: true,
      noEmit: true,
      customConditions: ['workspace-source'],
    });
    expect([
      ['outDir', 'rootDir', 'declarationDir', 'composite'].filter(
        (key) => key in options,
      ),
      options,
    ]).toEqual([
      [],
      expect.objectContaining({
        strict: true,
        noEmit: false,
        declaration: true,
        emitDeclarationOnly: true,
        customConditions: ['workspace-source'],
      }),
    ]);
  });
});
