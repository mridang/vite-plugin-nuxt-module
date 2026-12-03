import nodePath from 'node:path';
import { describe, expect, it } from '@jest/globals';
import ts from 'typescript';

import { EntryReexports } from '../../src/declarations/entry-reexports.js';
import { fixture } from '../utils/fixture.js';

/** The re-exports of the entry `src/module.ts` of a module whose sources are `files`. */
async function reexports(
  files: Readonly<Record<string, string>>,
): Promise<{ root: string; entries: EntryReexports }> {
  const root = await fixture(files);
  const sources = Object.keys(files).map((file) => nodePath.join(root, file));
  const program = ts.createProgram(sources, { strict: true, noEmit: true });
  return {
    root,
    entries: EntryReexports.read(ts, program, {
      [nodePath.join(root, 'src/module.ts')]: 'module.mjs',
    }),
  };
}

describe('EntryReexports.entryOf', () => {
  it('names the entry that re-exports everything a source exports', async () => {
    const { root, entries } = await reexports({
      'src/module.ts': 'export type * from "./types";\nexport default 1;\n',
      'src/types.ts': 'export interface A {}\nexport type B = string;\n',
    });
    expect(entries.entryOf(nodePath.join(root, 'src/types.ts'))).toBe(
      'module.mjs',
    );
  });

  it('names none when the entry leaves an export out', async () => {
    const { root, entries } = await reexports({
      'src/module.ts': 'export type { A } from "./types";\n',
      'src/types.ts': 'export interface A {}\nexport type B = string;\n',
    });
    expect(
      entries.entryOf(nodePath.join(root, 'src/types.ts')),
    ).toBeUndefined();
  });

  it('names none when the entry exports it under another name', async () => {
    const { root, entries } = await reexports({
      'src/module.ts': 'export type { A as Renamed } from "./types";\n',
      'src/types.ts': 'export interface A {}\n',
    });
    expect(
      entries.entryOf(nodePath.join(root, 'src/types.ts')),
    ).toBeUndefined();
  });

  it('names none for a source the program does not hold', async () => {
    const { root, entries } = await reexports({
      'src/module.ts': 'export default 1;\n',
    });
    expect(
      entries.entryOf(nodePath.join(root, 'src/missing.ts')),
    ).toBeUndefined();
  });
});
