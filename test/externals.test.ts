import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import nodePath from 'node:path';
import { beforeAll, describe, expect, it } from '@jest/globals';

import { ModuleExternals } from '../src/externals.js';
import { Matchers } from '../src/matchers.js';
import type { ExternalsOptions } from '../src/externals.js';

const LIT_PATTERN = /^lit$/u;
const ANY_PATTERN = /.*/u;

async function packageRoot(pkg: Record<string, unknown>): Promise<string> {
  const root = await mkdtemp(nodePath.join(tmpdir(), 'vite-externals-'));
  await writeFile(nodePath.join(root, 'package.json'), JSON.stringify(pkg));
  return root;
}

describe('ModuleExternals', () => {
  let root: string;
  const external = async (
    id: string,
    options?: ExternalsOptions,
  ): Promise<boolean> =>
    new Matchers(await ModuleExternals.of(root, options)).matches(id);

  beforeAll(async () => {
    root = await packageRoot({
      name: 'self-pkg',
      dependencies: { lit: '1', dompurify: '1' },
    });
  });

  it('lists the declared dependencies, the package itself, the extra matchers, then the builtins', async () => {
    const list = await ModuleExternals.of(root, { external: ['extra'] });
    expect([
      String(list[0]),
      String(list[1]),
      String(list[2]),
      list[3],
      String(list[4]),
    ]).toEqual([
      String.raw`/^lit(\/|$)/u`,
      String.raw`/^dompurify(\/|$)/u`,
      String.raw`/^self-pkg(\/|$)/u`,
      'extra',
      '/^node:/u',
    ]);
  });

  it('leaves out a declared dependency listed in bundle', async () => {
    expect(await external('lit', { bundle: [LIT_PATTERN] })).toBe(false);
  });

  it("keeps a self-import external so it never inlines a previous build's output", async () => {
    expect(await external('self-pkg/plain')).toBe(true);
  });

  it('inlines a self-import listed in bundle', async () => {
    expect(await external('self-pkg/plain', { bundle: [ANY_PATTERN] })).toBe(
      false,
    );
  });

  it('keeps the unprefixed builtins external', async () => {
    expect(await external('fs/promises')).toBe(true);
  });

  it('keeps builtins external whatever bundle says', async () => {
    expect(await external('events', { bundle: [ANY_PATTERN] })).toBe(true);
  });
});
