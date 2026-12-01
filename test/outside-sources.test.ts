import nodePath from 'node:path';
import { describe, expect, it } from '@jest/globals';

import { OutsideSources } from '../src/outside-sources.js';
import { ScriptTranspiler } from '../src/script-transpiler.js';
import { fixture } from './utils/fixture.js';

/** The sources a runtime file whose JavaScript is `code` loads from outside the runtime of `root`. */
async function collected(
  root: string,
  code: string,
): Promise<Readonly<Record<string, string>>> {
  return new OutsideSources(
    {
      runtimeDir: nodePath.join(root, 'src/runtime'),
      entry: { module: nodePath.join(root, 'src/module.ts') },
      extension: '.mjs',
      sourceRoot: nodePath.join(root, 'src'),
    },
    new ScriptTranspiler(undefined),
  ).collect([{ file: nodePath.join(root, 'src/runtime/a.js'), code }]);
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
