import { describe, expect, it } from '@jest/globals';

import { Matchers } from '../src/matchers.js';

const A_PREFIX_PATTERN = /^a/u;

describe('Matchers.escape', () => {
  it('matches the text literally', () => {
    const pattern = new RegExp(`^${Matchers.escape('@scope/a.b+c')}$`, 'u');
    expect([
      Matchers.escape('@scope/a.b+c'),
      pattern.test('@scope/a.b+c'),
      pattern.test('@scope/aXb+c'),
    ]).toEqual([String.raw`@scope\/a\.b\+c`, true, false]);
  });
});

describe('Matchers.forPackage', () => {
  it.each([
    ['lit', true],
    ['lit/decorators.js', true],
    ['lit-html', false],
  ])('matches %s: %s', (id, expected) => {
    expect(Matchers.forPackage('lit').test(id)).toBe(expected);
  });
});

describe('Matchers.matches', () => {
  it('compares strings exactly and tests patterns', () => {
    expect([
      new Matchers(['a']).matches('a'),
      new Matchers(['a']).matches('ab'),
      new Matchers([A_PREFIX_PATTERN]).matches('ab'),
    ]).toEqual([true, false, true]);
  });
});
