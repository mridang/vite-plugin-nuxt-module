import { writeFile } from 'node:fs/promises';
import nodePath from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from '@jest/globals';

import { isRecord } from '../src/is-record.js';
import { ModuleStub } from '../src/module-stub.js';
import { fixture, output } from './utils/fixture.js';
import { pathExists } from './utils/fs.js';

/** A module whose source exports a default object naming it. */
async function moduleRoot(): Promise<string> {
  return fixture({
    'package.json': JSON.stringify({ name: 'mod', type: 'module' }),
    'src/module.ts':
      'const name: string = "from source";\nexport default { name };\n',
  });
}

/** The stub of the module at `root`, written to `dist/module.mjs`. */
function stubOf(root: string): ModuleStub {
  return new ModuleStub(
    root,
    nodePath.join(root, 'src/module.ts'),
    nodePath.join(root, 'dist/module.mjs'),
  );
}

describe('ModuleStub.write', () => {
  it("loads the module's source through jiti", async () => {
    const root = await moduleRoot();
    await stubOf(root).write();
    // eslint-disable-next-line no-unsanitized/method -- loads the stub this test just wrote
    const loaded: unknown = await import(
      pathToFileURL(nodePath.join(root, 'dist/module.mjs')).href
    );
    const exported = isRecord(loaded) ? loaded.default : undefined;
    expect(isRecord(exported) ? exported.name : undefined).toBe('from source');
  });

  it('exports the default export of a source that has named exports too', async () => {
    const root = await fixture({
      'package.json': JSON.stringify({ name: 'mod', type: 'module' }),
      'src/module.ts':
        'export interface Options { a: number }\nexport const helper = 1;\nexport default function setup(): string {\n  return "setup";\n}\n',
    });
    await stubOf(root).write();
    // eslint-disable-next-line no-unsanitized/method -- loads the stub this test just wrote
    const loaded: unknown = await import(
      pathToFileURL(nodePath.join(root, 'dist/module.mjs')).href
    );
    expect(typeof (isRecord(loaded) ? loaded.default : undefined)).toBe(
      'function',
    );
  });

  it('writes nothing over a build that is already there', async () => {
    const root = await moduleRoot();
    await writeFile(nodePath.join(root, 'dist.mjs'), '');
    const stub = new ModuleStub(
      root,
      nodePath.join(root, 'src/module.ts'),
      nodePath.join(root, 'dist.mjs'),
    );
    expect([await stub.write(), await output(root, 'dist.mjs')]).toEqual([
      false,
      '',
    ]);
  });

  it('writes nothing when jiti is installed nowhere the module reaches', async () => {
    const root = await fixture({ 'src/module.ts': '' }, { link: [] });
    expect([
      await stubOf(root).write(),
      await pathExists(nodePath.join(root, 'dist/module.mjs')),
    ]).toEqual([false, false]);
  });
});

describe('ModuleStub.remove', () => {
  it('removes the stub', async () => {
    const root = await moduleRoot();
    const stub = stubOf(root);
    await stub.write();
    await stub.remove();
    expect(await pathExists(nodePath.join(root, 'dist/module.mjs'))).toBe(
      false,
    );
  });
});
