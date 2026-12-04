import nodePath from 'node:path';
import { describe, expect, it } from '@jest/globals';

import { RuntimeSpecifiers } from '../src/runtime-specifiers.js';
import { moduleRoot } from './utils/module-root.js';

describe('RuntimeSpecifiers.render', () => {
  it.each([
    ['index.mjs', './runtime/x.js'],
    ['utils/headers.mjs', '../runtime/x.js'],
    ['shared/a.b.mjs', '../runtime/x.js'],
  ])('imports a runtime file from %s as %s', async (fileName, expected) => {
    const view = await RuntimeSpecifiers.render(
      'import { x } from "nuxt-module-runtime:x.js";',
      fileName,
    );
    expect(view?.code).toBe(`import { x } from "${expected}";`);
  });

  it.each([
    ['module.cjs', './runtime/x.js'],
    ['shared/a.cjs', '../runtime/x.js'],
  ])(
    'requires a runtime file from the CommonJS chunk %s as %s',
    async (fileName, expected) => {
      const view = await RuntimeSpecifiers.render(
        'let x = require("nuxt-module-runtime:x.js");\nrequire("nuxt-module-runtime:x.js");',
        fileName,
      );
      expect(view?.code).toBe(
        `let x = require("${expected}");\nrequire("${expected}");`,
      );
    },
  );

  it('leaves a chunk without runtime imports alone', async () => {
    expect(
      await RuntimeSpecifiers.render(
        'import { x } from "./x.mjs";',
        'index.mjs',
      ),
    ).toBeNull();
  });
});

describe('RuntimeSpecifiers.importTypes', () => {
  it("names the runtime file of an inferred import type, whatever the declaring file's directory", async () => {
    const root = await moduleRoot({ 'src/runtime/x.ts': '' });
    expect(
      await new RuntimeSpecifiers(
        nodePath.join(root, 'src/runtime'),
      ).importTypes(
        'export declare const a: () => import("../runtime/x").X;',
        nodePath.join(root, 'src/deep/a.d.ts'),
      ),
    ).toBe(
      'export declare const a: () => import("nuxt-module-runtime:x.js").X;',
    );
  });
});
