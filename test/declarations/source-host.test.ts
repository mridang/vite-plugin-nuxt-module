import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from '@jest/globals';

import { SourceHost } from '../../src/declarations/source-host.js';
import { fixture } from '../utils/fixture.js';

/** A module whose preset imports a type from the module's own build output through an alias. */
async function selfOutputModule(): Promise<string> {
  return fixture(
    {
      'src/module.ts':
        'export interface Options {\n  a: number;\n}\nexport default 1;\n',
      'src/preset.ts':
        'import type { Options } from "~/dist/module.mjs";\nexport const o: Options = { a: 1 };\n',
      'dist/module.mjs': 'export default 1;\n',
    },
    { link: [] },
  );
}

/** The type errors of `src/preset.ts` in a program on a host with `outputs`. */
function errors(root: string, outputs: ReadonlyMap<string, string>): number[] {
  const options: ts.CompilerOptions = {
    noEmit: true,
    allowJs: true,
    strict: true,
    types: [],
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    paths: { '~/*': [path.join(root, '*')] },
  };
  const program = ts.createProgram({
    rootNames: [path.join(root, 'src/preset.ts')],
    options,
    host: new SourceHost(ts, options, outputs).create(),
  });
  return ts.getPreEmitDiagnostics(program).map((diagnostic) => diagnostic.code);
}

describe('SourceHost.create', () => {
  it("types an import of an entry's build output with the entry's source", async () => {
    const root = await selfOutputModule();
    expect(
      errors(
        root,
        new Map([
          [
            path.join(root, 'dist/module.mjs'),
            path.join(root, 'src/module.ts'),
          ],
        ]),
      ),
    ).toEqual([]);
  });

  it('leaves the import to the build output for an output it is not told of', async () => {
    const root = await selfOutputModule();
    expect(errors(root, new Map<string, string>())).toEqual([2614]);
  });
});
