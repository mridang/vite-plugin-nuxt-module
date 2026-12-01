import { describe, expect, it } from '@jest/globals';

import { DeclarationFinisher } from '../../src/declarations/rendered.js';

describe('DeclarationFinisher.starReExports', () => {
  it("sorts a module's package star re-exports by kind, leaving relative ones out", () => {
    expect(
      DeclarationFinisher.starReExports(
        'export type * from "core/types";\nexport * from "core";\nexport * from "./local";\nexport * as ns from "other";\n',
        '/pkg/src/types.ts',
      ),
    ).toEqual({ typeOnly: ['core/types'], value: ['core'] });
  });

  it('reads a declaration file and a .tsx module', () => {
    expect([
      DeclarationFinisher.starReExports(
        'export type * from "a";\n',
        '/pkg/src/x.d.ts',
      ).typeOnly,
      DeclarationFinisher.starReExports(
        'export type * from "b";\nexport const C = () => <div />;\n',
        '/pkg/src/x.tsx',
      ).typeOnly,
    ]).toEqual([['a'], ['b']]);
  });

  it('reads nothing from a module it cannot parse', () => {
    expect(
      DeclarationFinisher.starReExports('export type * from', '/pkg/src/x.ts'),
    ).toEqual({
      typeOnly: [],
      value: [],
    });
  });
});

describe('DeclarationFinisher.finish', () => {
  it('gives type back to a star re-export of a type-only package', () => {
    expect(
      DeclarationFinisher.finish(
        '// ü\nexport * from "core/types";\nexport * from "core";\nexport { a };\n',
        new Set(['core/types']),
      )?.code,
    ).toBe(
      '// ü\nexport type * from "core/types";\nexport * from "core";\nexport { a };\n',
    );
  });

  it('makes a chunk without module syntax a module', () => {
    expect(
      DeclarationFinisher.finish('declare const a: number;\n', new Set())?.code,
    ).toBe('declare const a: number;\n\nexport {};\n');
  });

  it('leaves a finished chunk alone', () => {
    expect(
      DeclarationFinisher.finish(
        'export declare const a: number;\n',
        new Set(['x']),
      ),
    ).toBeNull();
  });
});
