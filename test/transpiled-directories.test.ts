import nodePath from 'node:path';
import { describe, expect, it } from '@jest/globals';

import { TranspiledDirectories } from '../src/transpiled-directories.js';
import { moduleRoot } from './utils/module-root.js';

const OUTSIDE_SOURCE_ROOT_PATTERN = /must lie inside the source root/u;
const OVERLAPS_RUNTIME_PATTERN = /overlaps the runtime directory/u;
const NOT_FOUND_PATTERN = /transpileDirs src\/missing not found/u;

describe('TranspiledDirectories.resolve', () => {
  it('writes a directory under the source root to its path relative to it', async () => {
    const root = await moduleRoot({ 'src/features/llms.ts': '' });
    expect(
      await TranspiledDirectories.resolve(
        root,
        nodePath.join(root, 'src'),
        undefined,
        ['src/features'],
      ),
    ).toEqual([
      { directory: nodePath.join(root, 'src/features'), out: 'features' },
    ]);
  });

  it('fails when a directory does not exist', async () => {
    const root = await moduleRoot({ 'src/module.ts': '' });
    await expect(
      TranspiledDirectories.resolve(
        root,
        nodePath.join(root, 'src'),
        undefined,
        ['src/missing'],
      ),
    ).rejects.toThrow(NOT_FOUND_PATTERN);
  });

  it('fails when a directory lies outside the source root', async () => {
    const root = await moduleRoot({ 'lib/a.ts': '', 'src/module.ts': '' });
    await expect(
      TranspiledDirectories.resolve(
        root,
        nodePath.join(root, 'src'),
        undefined,
        ['lib'],
      ),
    ).rejects.toThrow(OUTSIDE_SOURCE_ROOT_PATTERN);
  });

  it('fails when a directory is the runtime directory or lies inside it', async () => {
    const root = await moduleRoot({ 'src/runtime/x/y.ts': '' });
    const runtimeDir = nodePath.join(root, 'src/runtime');
    await expect(
      TranspiledDirectories.resolve(
        root,
        nodePath.join(root, 'src'),
        runtimeDir,
        ['src/runtime/x'],
      ),
    ).rejects.toThrow(OVERLAPS_RUNTIME_PATTERN);
  });

  it('fails when a directory would be written where the runtime is, without a runtime', async () => {
    const root = await moduleRoot({ 'src/runtime/x.ts': '' });
    await expect(
      TranspiledDirectories.resolve(
        root,
        nodePath.join(root, 'src'),
        undefined,
        ['src/runtime'],
      ),
    ).rejects.toThrow(OVERLAPS_RUNTIME_PATTERN);
  });
});
