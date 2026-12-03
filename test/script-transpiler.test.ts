import nodePath from 'node:path';
import { describe, expect, it } from '@jest/globals';

import { ScriptTranspiler } from '../src/script-transpiler.js';
import { fixture } from './utils/fixture.js';

const IMPORT_PATTERN = /\bimport\b/u;

/** A module whose tsconfig keeps type-only imports as side-effect imports, as Nuxt's generated one does. */
async function verbatimModule(source: string): Promise<string> {
  return fixture({
    'package.json': '{}',
    'tsconfig.json': JSON.stringify({
      compilerOptions: { verbatimModuleSyntax: true },
    }),
    'src/a.ts': source,
  });
}

describe('ScriptTranspiler.transpile', () => {
  it.each([
    ['an import type declaration', 'import type { A } from "./types";\n'],
    ['type-only specifiers', 'import { type A } from "./types";\n'],
  ])(
    'leaves no import of a module reached through %s, whatever verbatimModuleSyntax says',
    async (_label, header) => {
      const root = await verbatimModule(
        `${header}export const a = (value: A): A => value;\n`,
      );
      const transpiler = new ScriptTranspiler(
        nodePath.join(root, 'tsconfig.json'),
      );
      expect(
        await transpiler.transpile(nodePath.join(root, 'src/a.ts')),
      ).not.toMatch(IMPORT_PATTERN);
    },
  );

  it('applies the tsconfig it is given by path, not the nearest one', async () => {
    const root = await fixture({
      'tsconfig.json': JSON.stringify({
        compilerOptions: { useDefineForClassFields: true },
      }),
      'tsconfig.lib.json': JSON.stringify({
        compilerOptions: { useDefineForClassFields: false },
      }),
      'src/a.ts': 'export class A {\n  x = 1;\n}\n',
    });
    expect(
      await new ScriptTranspiler(
        nodePath.join(root, 'tsconfig.lib.json'),
      ).transpile(nodePath.join(root, 'src/a.ts')),
    ).toContain('this.x = 1');
  });

  it('fails on a script that does not parse, naming it', async () => {
    const root = await fixture({ 'src/a.ts': 'export const = 1;\n' });
    await expect(
      new ScriptTranspiler(undefined).transpile(
        nodePath.join(root, 'src/a.ts'),
      ),
    ).rejects.toThrow(`cannot transpile ${nodePath.join(root, 'src/a.ts')}`);
  });

  it('copies plain JavaScript as it is', async () => {
    const root = await fixture({ 'src/a.js': 'export const a = 1 ;\n' });
    expect(
      await new ScriptTranspiler(undefined).transpile(
        nodePath.join(root, 'src/a.js'),
      ),
    ).toBe('export const a = 1 ;\n');
  });
});

describe('ScriptTranspiler.code', () => {
  it("keeps an import a component's template may use when asked to", async () => {
    expect(
      await new ScriptTranspiler(undefined).code(
        'import { label } from "./label";\n',
        '/m/Banner.vue.ts',
        true,
      ),
    ).toContain('import { label } from "./label"');
  });
});
