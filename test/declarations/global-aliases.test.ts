import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from '@jest/globals';

import { GlobalAliases } from '../../src/declarations/global-aliases.js';
import { fixture } from '../utils/fixture.js';

/**
 * A module whose declaration TypeScript writes with `globalThis.EventHandler`: Nuxt's generated
 * types make h3's `EventHandler` global, and the module's own `EventHandler` shadows it.
 */
async function nitroModule(from = 'h3'): Promise<string> {
  return fixture(
    {
      'node_modules/h3/package.json': JSON.stringify({
        name: 'h3',
        version: '1.0.0',
        types: 'index.d.ts',
      }),
      'node_modules/h3/index.d.ts':
        'export interface EventHandler<T = unknown> {\n  (event: T): void;\n}\n',
      '.nuxt/types/imports.d.ts': `declare global {\n  // @ts-ignore\n  export type { EventHandler } from "${from}";\n}\nexport {};\n`,
      'src/local.ts': 'export type EventHandler = number;\n',
      'src/handler.ts':
        'import type { EventHandler } from "./local";\nexport const handler = (h: globalThis.EventHandler<string>, n: EventHandler) => [h, n] as const;\n',
    },
    { link: [] },
  );
}

/** The declaration of `src/handler.ts`, and the aliases of the program that emitted it. */
function emitted(root: string) {
  const program = ts.createProgram(
    [
      path.join(root, 'src/handler.ts'),
      path.join(root, '.nuxt/types/imports.d.ts'),
    ],
    {
      declaration: true,
      emitDeclarationOnly: true,
      strict: true,
      types: [],
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
    },
  );
  const texts: string[] = [];
  program.emit(undefined, (file, text) => {
    if (file.endsWith('handler.d.ts')) {
      texts.push(text);
    }
  });
  return { text: texts.join(''), aliases: new GlobalAliases(ts, program) };
}

describe('GlobalAliases.rewrite', () => {
  it("names a package's type the generated types made global by its package", async () => {
    const { text, aliases } = emitted(await nitroModule());
    expect(aliases.rewrite(text)).toContain(
      'import("h3").EventHandler<string>',
    );
  });

  it('names a package the generated types re-export by a path into node_modules by its package', async () => {
    const { text, aliases } = emitted(
      await nitroModule('../../node_modules/h3'),
    );
    expect(aliases.rewrite(text)).toContain(
      'import("h3").EventHandler<string>',
    );
  });

  it('leaves a declaration without global types alone', async () => {
    const { aliases } = emitted(await nitroModule());
    expect(aliases.rewrite('export declare const a: number;\n')).toBe(
      'export declare const a: number;\n',
    );
  });
});
