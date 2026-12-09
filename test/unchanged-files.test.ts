import {
  mkdir,
  mkdtemp,
  realpath,
  rm,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import nodePath from 'node:path';
import { afterEach, describe, expect, it } from '@jest/globals';

import { UnchangedFiles } from '../src/unchanged-files.js';
import { modifiedAt } from './utils/fs.js';

const OLD = 1_000_000_000;

const directories: string[] = [];
async function directory(files: Record<string, string>): Promise<string> {
  const root = await realpath(
    await mkdtemp(nodePath.join(tmpdir(), 'unchanged-files-')),
  );
  directories.push(root);
  for (const [name, text] of Object.entries(files)) {
    await mkdir(nodePath.dirname(nodePath.join(root, name)), {
      recursive: true,
    });
    await writeFile(nodePath.join(root, name), text);
    await utimes(nodePath.join(root, name), OLD, OLD);
  }
  return root;
}
afterEach(async () => {
  for (const d of directories.splice(0)) {
    await rm(d, { recursive: true, force: true });
  }
});

const mtime = async (root: string, name: string): Promise<number> => {
  const ms = await modifiedAt(nodePath.join(root, name));
  return ms / 1000;
};

describe('UnchangedFiles', () => {
  it('gives a file written again with the same text its time back', async () => {
    const root = await directory({ 'a.json': '{}' });
    const before = await UnchangedFiles.capture([root]);
    await writeFile(nodePath.join(root, 'a.json'), '{}');
    await before.restore();
    expect(await mtime(root, 'a.json')).toBe(OLD);
  });

  it('leaves a file whose text changed with the time of the change', async () => {
    const root = await directory({ 'a.json': '{}' });
    const before = await UnchangedFiles.capture([root]);
    await writeFile(nodePath.join(root, 'a.json'), '{"a":1}');
    await before.restore();
    expect(await mtime(root, 'a.json')).toBeGreaterThan(OLD);
  });

  it('keeps the times of files in nested directories', async () => {
    const root = await directory({
      'types/deep/a.d.ts': 'declare const a: 1;',
    });
    const before = await UnchangedFiles.capture([root]);
    await writeFile(
      nodePath.join(root, 'types/deep/a.d.ts'),
      'declare const a: 1;',
    );
    await before.restore();
    expect(await mtime(root, 'types/deep/a.d.ts')).toBe(OLD);
  });

  it('records every directory it is given', async () => {
    const first = await directory({ 'a.txt': 'a' });
    const second = await directory({ 'b.txt': 'b' });
    const before = await UnchangedFiles.capture([first, second]);
    await writeFile(nodePath.join(first, 'a.txt'), 'a');
    await writeFile(nodePath.join(second, 'b.txt'), 'b');
    await before.restore();
    expect([await mtime(first, 'a.txt'), await mtime(second, 'b.txt')]).toEqual(
      [OLD, OLD],
    );
  });

  it('ignores a file that is gone, a directory that is missing and a file that is new', async () => {
    const root = await directory({ 'gone.txt': 'x' });
    const before = await UnchangedFiles.capture([
      root,
      nodePath.join(root, 'missing'),
    ]);
    await rm(nodePath.join(root, 'gone.txt'));
    await writeFile(nodePath.join(root, 'new.txt'), 'y');
    await expect(before.restore()).resolves.toBeUndefined();
    expect(await mtime(root, 'new.txt')).toBeGreaterThan(OLD);
  });
});
