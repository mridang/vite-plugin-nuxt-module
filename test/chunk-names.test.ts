import { describe, expect, it } from '@jest/globals';

import { ChunkNames } from '../src/chunk-names.js';

describe('ChunkNames.fileNames', () => {
  it.each([
    ['@nuxt/icon', false, 'shared/icon.[hash].mjs'],
    ['nuxt-security', false, 'shared/nuxt-security.[hash].mjs'],
    [undefined, false, 'shared/default.[hash].mjs'],
    ['@nuxt/content', true, 'chunks/[name].mjs'],
  ])(
    'names a chunk of %s (dynamic entry: %s) %s',
    (name, isDynamicEntry, expected) => {
      expect(
        ChunkNames.forPackage(name).fileNames('.mjs')({ isDynamicEntry }),
      ).toBe(expected);
    },
  );
});
