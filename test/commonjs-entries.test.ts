import { describe, expect, it } from '@jest/globals';

import { CommonjsEntries } from '../src/commonjs-entries.js';

describe('CommonjsEntries.of', () => {
  it('keeps the entries whose require target is their CommonJS file in outDir', () => {
    const entries = new CommonjsEntries(
      {
        '.': { import: './out/module.mjs', require: './out/module.cjs' },
        './index': { import: './out/index.mjs' },
      },
      'out',
    );
    expect(entries.of(['module', 'index'])).toEqual(['module']);
  });

  it('keeps every entry when the exports map names no require target', () => {
    expect(
      new CommonjsEntries({ '.': './dist/module.mjs' }, 'dist').of([
        'module',
        'index',
      ]),
    ).toEqual(['module', 'index']);
  });
});
