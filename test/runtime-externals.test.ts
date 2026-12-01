import nodePath from 'node:path';
import { describe, expect, it } from '@jest/globals';

import { RuntimeExternals } from '../src/runtime-externals.js';
import { moduleRoot } from './utils/module-root.js';

describe('RuntimeExternals.declarationPlugin', () => {
  const resolveId = async (root: string, id: string) =>
    RuntimeExternals.declarationPlugin(
      nodePath.join(root, 'src/runtime'),
    ).resolveId(id, nodePath.join(root, 'src/index.ts'));

  it.each([['./runtime/composables/use'], ['./runtime/composables/use.js']])(
    'imports the runtime file %s is written for instead of inlining its types',
    async (id) => {
      const root = await moduleRoot({
        'src/runtime/composables/use.ts': '',
        'src/index.ts': '',
      });
      expect(await resolveId(root, id)).toEqual({
        id: 'nuxt-module-runtime:composables/use.js',
        external: true,
      });
    },
  );

  it('keeps a package import external', async () => {
    expect(await resolveId(await moduleRoot({}), 'h3')).toEqual({
      id: 'h3',
      external: true,
    });
  });
});
