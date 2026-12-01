import { describe, expect, it } from '@jest/globals';

import { posixPath } from '../src/posix-path.js';

describe('posixPath', () => {
  it('spells a Windows path the way Vite spells module ids', () => {
    expect(posixPath(String.raw`C:\pkg\src\index.ts`)).toBe(
      'C:/pkg/src/index.ts',
    );
  });
});
