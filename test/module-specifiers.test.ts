import { describe, expect, it } from '@jest/globals';

import { ModuleSpecifiers } from '../src/module-specifiers.js';

describe('ModuleSpecifiers.of', () => {
  it('lists imports, re-exports, import() calls and import types in order', () => {
    const code = [
      'import a from "./a";',
      'export * from "./b";',
      'export type { C } from "./c";',
      'const d = import("./d");',
      'type E = import("./e").E;',
    ].join('\n');
    expect(
      ModuleSpecifiers.of(code).map(({ specifier, typeOnly }) => [
        specifier,
        typeOnly,
      ]),
    ).toEqual([
      ['./a', false],
      ['./b', false],
      ['./c', true],
      ['./d', false],
      ['./e', true],
    ]);
  });

  it('reads the imports inside a declare module block', () => {
    const code = 'declare module "x" {\n  import type { Y } from "./y";\n}\n';
    expect(
      ModuleSpecifiers.of(code, 'a.d.ts').map(({ specifier }) => specifier),
    ).toEqual(['./y']);
  });

  it('reads the script blocks of a single-file component', () => {
    const code =
      '<template><div /></template>\n<script setup lang="ts">\nimport x from "./x";\n</script>\n';
    const [{ specifier, start, end }] = ModuleSpecifiers.of(code, 'C.vue');
    expect([specifier, code.slice(start, end)]).toEqual(['./x', '"./x"']);
  });
});

describe('ModuleSpecifiers.rewrite', () => {
  it('replaces the specifiers the function maps, keeping their quotes', () => {
    expect(
      ModuleSpecifiers.rewrite(
        'import a from \'./a\';\nimport b from "b";\n',
        (specifier) => (specifier === './a' ? './a.js' : undefined),
      ),
    ).toBe('import a from \'./a.js\';\nimport b from "b";\n');
  });
});

describe('ModuleSpecifiers.packageName', () => {
  it.each([
    ['vue', 'vue'],
    ['@nuxt/kit/dist', '@nuxt/kit'],
    ['./a', undefined],
    ['#imports', undefined],
    ['~/a', undefined],
    ['node:fs', undefined],
  ])('%s names %s', (specifier, name) => {
    expect(ModuleSpecifiers.packageName(specifier)).toBe(name);
  });
});
