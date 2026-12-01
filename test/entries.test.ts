import path from 'node:path';
import { describe, expect, it } from '@jest/globals';

import { EntryMap } from '../src/entries.js';

const DUPLICATE_INDEX_NAME_PATTERN =
  /src\/a\/index\.ts and src\/b\/index\.ts are both named "index"/u;

describe('EntryMap.nameOf', () => {
  it('drops the directory and the extension', () => {
    expect(EntryMap.nameOf('./src/lib/index.server.ts')).toBe('index.server');
  });
});

describe('EntryMap.fromOption', () => {
  it('names listed files after their file name', () => {
    expect(EntryMap.fromOption(['src/a.ts', 'src/b/c.tsx']).entries).toEqual({
      a: 'src/a.ts',
      c: 'src/b/c.tsx',
    });
  });

  it('refuses two listed files with the same name instead of dropping one', () => {
    expect(
      () => EntryMap.fromOption(['src/a/index.ts', 'src/b/index.ts']).entries,
    ).toThrow(DUPLICATE_INDEX_NAME_PATTERN);
  });

  it('keeps the names of a map', () => {
    expect(
      EntryMap.fromOption({ 'runtime/plugin': 'src/runtime/plugin.ts' })
        .entries,
    ).toEqual({
      'runtime/plugin': 'src/runtime/plugin.ts',
    });
  });
});

describe('EntryMap.resolved', () => {
  it('resolves every file against the root', () => {
    expect(new EntryMap({ index: 'src/index.ts' }).resolved('/pkg')).toEqual({
      index: path.join('/pkg', 'src/index.ts'),
    });
  });
});
