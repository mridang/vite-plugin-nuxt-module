import { describe, expect, it } from '@jest/globals';

import { CommonjsDefault } from '../../src/declarations/commonjs-default.js';

describe('CommonjsDefault.rewrite', () => {
  it('declares a default beside inline type exports as export =, the types on a merged namespace', () => {
    expect(
      CommonjsDefault.rewrite(
        'export interface Options {\n  a?: string;\n}\nexport type Mode = "a" | "b";\ndeclare const _default: (o: Options) => Mode;\nexport { _default as default };\n',
      )?.code,
    ).toBe(
      'interface Options {\n  a?: string;\n}\ntype Mode = "a" | "b";\ndeclare const _default: (o: Options) => Mode;\n\n\ndeclare namespace _default {\n  export type { Options, Mode };\n}\nexport = _default;\n',
    );
  });

  it('keeps renamed type exports by name', () => {
    expect(
      CommonjsDefault.rewrite(
        'interface Other {}\ninterface Local {}\ndeclare function main(): void;\nexport { type Other as Renamed, Local, main as default };\n',
      )?.code,
    ).toContain(
      'declare namespace main {\n  export type { Other as Renamed, Local };\n}\nexport = main;\n',
    );
  });

  it('declares a default exported by an export default statement as export =', () => {
    expect(
      CommonjsDefault.rewrite(
        'export interface Options {}\ndeclare const plugin: () => Options;\nexport default plugin;\n',
      )?.code,
    ).toContain('export = plugin;\n');
  });

  it.each([
    [
      'a value besides the default',
      'declare const a: 1;\ndeclare const _default: () => void;\nexport { a, _default as default };\n',
    ],
    [
      'an inline value declaration',
      'export declare const a: 1;\ndeclare const _default: () => void;\nexport { _default as default };\n',
    ],
    [
      'a re-export from another module',
      'export { type A } from "a";\ndeclare const _default: () => void;\nexport { _default as default };\n',
    ],
    [
      'a star re-export',
      'export type * from "a";\ninterface B {}\ndeclare const _default: () => void;\nexport { type B, _default as default };\n',
    ],
    [
      'an imported value re-exported',
      'import { a } from "a";\ninterface B {}\ndeclare const _default: () => void;\nexport { a, type B, _default as default };\n',
    ],
    [
      'a type-only import re-exported',
      'import type { Schema } from "s";\ninterface B {}\ndeclare const _default: () => void;\nexport { type Schema, type B, _default as default };\n',
    ],
    [
      'an inline type import re-exported under another name',
      'import { type Other } from "./shared/x.cjs";\ndeclare const _default: () => void;\nexport { Other as Renamed, _default as default };\n',
    ],
    [
      'an imported default',
      'import main from "m";\ninterface B {}\nexport { type B, main as default };\n',
    ],
    [
      'a type-only default',
      'interface A {}\ninterface B {}\nexport { type A as default, type B };\n',
    ],
    [
      'no type export',
      'declare const _default: () => void;\nexport { _default as default };\n',
    ],
    ['no default', 'export interface A {}\nexport type B = A;\n'],
    [
      'export = already',
      'declare const _default: () => void;\nexport = _default;\n',
    ],
  ])('leaves a chunk with %s alone', (_case, code) => {
    expect(CommonjsDefault.rewrite(code)).toBeNull();
  });
});
