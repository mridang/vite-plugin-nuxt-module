import nodePath from 'node:path';
import { describe, expect, it } from '@jest/globals';

import { OutsideSources } from '../src/outside-sources.js';
import { ScriptTranspiler } from '../src/script-transpiler.js';
import { fixture } from './utils/fixture.js';

/** The outside sources of a module at `root`. */
function sourcesOf(root: string): OutsideSources {
  return new OutsideSources(
    {
      runtimeDir: nodePath.join(root, 'src/runtime'),
      entry: { module: nodePath.join(root, 'src/module.ts') },
      extension: '.mjs',
      sourceRoot: nodePath.join(root, 'src'),
    },
    new ScriptTranspiler(undefined),
  );
}

/** The sources a runtime file whose JavaScript is `code` loads from outside the runtime of `root`. */
async function collected(
  root: string,
  code: string,
): Promise<Readonly<Record<string, string>>> {
  return sourcesOf(root).collect([
    { file: nodePath.join(root, 'src/runtime/a.js'), code },
  ]);
}

/** The sources the emitted declarations import, by declaration file relative to `root`. */
async function declared(
  root: string,
  inputs: readonly string[],
  emitted: Readonly<Record<string, string>>,
): Promise<Readonly<Record<string, string>>> {
  return sourcesOf(root).declared(
    inputs.map((input) => nodePath.join(root, input)),
    new Map(
      Object.entries(emitted).map(([file, text]) => [
        nodePath.join(root, file),
        text,
      ]),
    ),
  );
}

describe('OutsideSources.collect', () => {
  it('follows the imports of a source it collects, mapping each to its output path', async () => {
    const root = await fixture({
      'src/module.ts': '',
      'src/config.ts':
        'import { merge } from "./utils/merge";\nexport const c = merge;\n',
      'src/utils/merge.ts': 'export const merge = 1;\n',
    });
    expect(await collected(root, 'import { c } from "../config";\n')).toEqual({
      [nodePath.join(root, 'src/config.ts')]: 'config.mjs',
      [nodePath.join(root, 'src/utils/merge.ts')]: 'utils/merge.mjs',
    });
  });

  it('does not follow an import a source keeps only for its types', async () => {
    const root = await fixture({
      'src/module.ts': '',
      'src/config.ts':
        'import type { Options } from "./types";\nexport const c = (o: Options): Options => o;\n',
      'src/types.ts': 'export interface Options { a: number }\n',
    });
    expect(await collected(root, 'import { c } from "../config";\n')).toEqual({
      [nodePath.join(root, 'src/config.ts')]: 'config.mjs',
    });
  });

  it('leaves out a bundled entry', async () => {
    const root = await fixture({ 'src/module.ts': '' });
    expect(await collected(root, 'import m from "../module";\n')).toEqual({});
  });
});

describe('OutsideSources.declared', () => {
  it('follows the imports of the declarations, mapping each source to its output path', async () => {
    const root = await fixture({
      'src/module.ts': '',
      'src/types/index.ts': '',
      'src/types/headers.ts': '',
    });
    expect(
      await declared(root, ['src/runtime/a.ts'], {
        'src/runtime/a.d.ts':
          'import type { H } from "../types";\nexport declare const a: H;\n',
        'src/types/index.d.ts': 'export type { H } from "./headers.js";\n',
        'src/types/headers.d.ts': 'export type H = string;\n',
      }),
    ).toEqual({
      [nodePath.join(root, 'src/types/index.ts')]: 'types/index.mjs',
      [nodePath.join(root, 'src/types/headers.ts')]: 'types/headers.mjs',
    });
  });

  it('leaves out a source already declared', async () => {
    const root = await fixture({
      'src/module.ts': '',
      'src/utils/merge.ts': '',
    });
    expect(
      await declared(root, ['src/runtime/a.ts', 'src/utils/merge.ts'], {
        'src/runtime/a.d.ts':
          'import type { merge } from "../utils/merge";\nexport declare const a: typeof merge;\n',
        'src/utils/merge.d.ts': 'export declare const merge = 1;\n',
      }),
    ).toEqual({});
  });

  it('leaves out a bundled entry', async () => {
    const root = await fixture({ 'src/module.ts': '' });
    expect(
      await declared(root, ['src/runtime/a.ts'], {
        'src/runtime/a.d.ts':
          'import type m from "../module";\nexport declare const a: typeof m;\n',
      }),
    ).toEqual({});
  });
});
