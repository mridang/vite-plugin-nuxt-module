import { describe, expect, it } from '@jest/globals';

import {
  ASSET_IMPORT,
  CSS_MODULE_IMPORT,
  STRING_ASSET_IMPORT,
} from '../../src/declarations/asset-declarations.js';

describe('ASSET_IMPORT', () => {
  it.each([
    ['./x.css?inline', true],
    ['./template.liquid', true],
    ['./x.ts', false],
  ])('treats %s as an asset: %s', (id, expected) => {
    expect(ASSET_IMPORT.test(id)).toBe(expected);
  });
});

describe('STRING_ASSET_IMPORT', () => {
  it.each([
    ['./x.css?inline', true],
    ['./template.liquid', true],
    ['./logo.svg?react', false],
    ['./worker.ts?worker', false],
    ['./x.module.css', false],
    ['./x.module.css?inline', true],
  ])('types %s as a string: %s', (id, expected) => {
    expect(STRING_ASSET_IMPORT.test(id)).toBe(expected);
  });
});

describe('CSS_MODULE_IMPORT', () => {
  it.each([
    ['./x.module.css', true],
    ['./x.module.scss', true],
    ['./x.css', false],
  ])('types %s as a class map: %s', (id, expected) => {
    expect(CSS_MODULE_IMPORT.test(id)).toBe(expected);
  });
});

describe('ASSET_IMPORT as rebuilt from its parts', () => {
  const old = new RegExp(
    [
      String.raw`\?[a-z]+$`,
      String.raw`\.(css|liquid|svg|png|jpe?g|gif|webp|woff2?)$`,
      String.raw`\.module\.(css|scss|sass|less|styl|stylus|pcss|postcss|sss)$`,
    ].join('|'),
    'u',
  );

  it.each([
    './x.css?inline',
    './x.liquid',
    './x.svg?react',
    './x.module.scss',
    './x.ts',
    './x.module.ts',
    'x?',
    '',
  ])('treats %j like the old pattern', (specifier) => {
    expect(ASSET_IMPORT.test(specifier)).toBe(old.test(specifier));
  });

  it('matches the old pattern on seeded random specifiers', () => {
    let state = 13;
    const random = (): number => {
      state = (Math.imul(state, 1_664_525) + 1_013_904_223 + 2 ** 32) % 2 ** 32;
      return state / 2 ** 32;
    };
    const pieces = [
      '.',
      'css',
      'scss',
      'module',
      'svg',
      'png',
      'jpg',
      'jpeg',
      '?',
      'raw',
      'x',
      '/',
    ];
    for (let index = 0; index < 20_000; index += 1) {
      let specifier = '';
      for (let position = 0; position < 5; position += 1) {
        specifier += pieces[Math.floor(random() * pieces.length)];
      }
      expect(ASSET_IMPORT.test(specifier)).toBe(old.test(specifier));
    }
  });

  it('agrees on a long adversarial input', () => {
    const specifier = `${'?a'.repeat(50_000)}.module.`;
    expect(ASSET_IMPORT.test(specifier)).toBe(old.test(specifier));
  });
});
