import nodePath from 'node:path';
import { describe, expect, it } from '@jest/globals';

import { RuntimeDirectory } from '../src/runtime-directory.js';
import { moduleRoot } from './utils/module-root.js';

describe('RuntimeDirectory.files', () => {
  it('leaves out tests, stories and the excluded globs', async () => {
    const root = await moduleRoot({
      'src/runtime/a.ts': '',
      'src/runtime/a.test.ts': '',
      'src/runtime/b.stories.ts': '',
      'src/runtime/__tests__/c.ts': '',
      'src/runtime/fixtures/d.ts': '',
    });
    expect(
      await new RuntimeDirectory(nodePath.join(root, 'src/runtime')).files([
        'fixtures/**',
      ]),
    ).toEqual(['a.ts']);
  });
});
