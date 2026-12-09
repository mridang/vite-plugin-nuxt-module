import nodePath from 'node:path';
import { describe, expect, it } from '@jest/globals';

import { AmbientDeclarations } from '../src/ambient-declarations.js';
import { fixture } from './utils/fixture.js';

describe('AmbientDeclarations.find', () => {
  it('splits global declarations from module augmentations and leaves other modules out', async () => {
    const root = await fixture(
      {
        'shims.d.ts': 'declare const VERSION: string;\n',
        'src/augment.d.ts':
          'export {};\ndeclare module "h3" {\n  interface H3EventContext { a?: string }\n}\n',
        'src/types.d.ts': 'export interface A {}\n',
        'src/runtime/env.d.ts': 'declare const RUNTIME: string;\n',
        'dist/types.d.ts': 'declare const BUILT: string;\n',
        'playground/env.d.ts': 'declare const PLAYGROUND: string;\n',
        '.nuxt/nuxt.d.ts': 'declare const GENERATED: string;\n',
      },
      { link: [] },
    );
    const found = await AmbientDeclarations.scan(root, [
      nodePath.join(root, 'src/runtime'),
      nodePath.join(root, 'dist'),
    ]);
    expect([found.globals, found.augmentations]).toEqual([
      [nodePath.join(root, 'shims.d.ts')],
      [nodePath.join(root, 'src/augment.d.ts')],
    ]);
  });

  it('reads a declaration with an import as a module, which types only its importers', async () => {
    const root = await fixture(
      { 'typed.d.ts': 'import type { A } from "./a";\ndeclare const a: A;\n' },
      { link: [] },
    );
    const found = await AmbientDeclarations.scan(root, []);
    expect([found.globals, found.augmentations]).toEqual([[], []]);
  });
});
