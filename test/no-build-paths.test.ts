import { describe, expect, it } from '@jest/globals';

import { BuildPathGuard } from '../src/no-build-paths.js';

const MJS_A_PATTERN = /a\.mjs/u;

describe('BuildPathGuard.leaking', () => {
  it('names the files that contain the workspace path', () => {
    expect(
      new BuildPathGuard('/repo').leaking([
        ['a.mjs', '//#region \0liquid:/repo/packages/x/default.liquid'],
        ['b.mjs', '//#region src/b.ts'],
      ]),
    ).toEqual(['a.mjs']);
  });
});

describe('BuildPathGuard.assert', () => {
  it('fails on output that names the workspace path', () => {
    expect(() =>
      new BuildPathGuard('/repo').assert([
        ['a.mjs', 'import "/repo/src/a.ts";'],
      ]),
    ).toThrow(MJS_A_PATTERN);
  });

  it('accepts output with relative paths only', () => {
    expect(() =>
      new BuildPathGuard('/repo').assert([['a.mjs', 'import "./a.mjs";']]),
    ).not.toThrow();
  });
});
