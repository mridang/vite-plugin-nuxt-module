import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import nodePath from 'node:path';
import { afterEach, describe, expect, it } from '@jest/globals';

import './utils/realm.js';
import { isRecord } from '../src/is-record.js';
import { PrepareCommand, USAGE } from '../src/prepare-command.js';

const NO_CONFIG_PATTERN = /no Vite config found/u;
const NO_PLUGIN_PATTERN = /no nuxtModule\(\) plugin/u;
const NEEDS_FILE_PATTERN = /--config needs a file/u;
const UNEXPECTED_FLAG_PATTERN = /unexpected argument --stub/u;
const UNEXPECTED_SECOND_ROOT_PATTERN = /unexpected argument other/u;

/**
 * A stand-in for the plugin that `nuxtModule()` returns: it carries the same prepare under the
 * same key and writes the Vite config it is given where the test can read it.
 */
const FAKE_PLUGIN =
  "{ name: 'fake', nuxtModulePrepare: async (user) => writeFile(join(user.root, 'prepared.json'), JSON.stringify(user)) }";

const HEAD =
  "import { writeFile } from 'node:fs/promises';\nimport { join } from 'node:path';\n";

const directories: string[] = [];
async function tree(files: Record<string, string>): Promise<string> {
  const root = await realpath(
    await mkdtemp(nodePath.join(tmpdir(), 'prepare-command-')),
  );
  directories.push(root);
  for (const [name, text] of Object.entries(files)) {
    await mkdir(nodePath.dirname(nodePath.join(root, name)), {
      recursive: true,
    });
    await writeFile(nodePath.join(root, name), text);
  }
  return root;
}
afterEach(async () => {
  for (const d of directories.splice(0)) {
    await rm(d, { recursive: true, force: true });
  }
});

async function prepared(root: string): Promise<Record<string, unknown>> {
  const config: unknown = JSON.parse(
    await readFile(nodePath.join(root, 'prepared.json'), 'utf8'),
  );
  if (!isRecord(config)) {
    throw new TypeError(
      'the fake plugin wrote a config of an unexpected shape',
    );
  }
  return config;
}

describe('PrepareCommand.parse', () => {
  it('takes a root and a config file', () => {
    expect(PrepareCommand.parse(['app', '--config', 'v.config.ts'])).toEqual(
      new PrepareCommand('app', 'v.config.ts'),
    );
  });

  it('takes the short form of the config flag', () => {
    expect(PrepareCommand.parse(['-c', 'v.config.ts'])).toEqual(
      new PrepareCommand(undefined, 'v.config.ts'),
    );
  });

  it('takes no arguments', () => {
    expect(PrepareCommand.parse([])).toEqual(new PrepareCommand());
  });

  it('answers help with the usage', () => {
    expect([
      PrepareCommand.parse(['--help']),
      PrepareCommand.parse(['-h']),
    ]).toEqual([USAGE, USAGE]);
  });

  it('refuses a config flag without a file', () => {
    expect(() => PrepareCommand.parse(['--config'])).toThrow(
      NEEDS_FILE_PATTERN,
    );
  });

  it('refuses a flag it does not know, such as --stub', () => {
    expect(() => PrepareCommand.parse(['--stub'])).toThrow(
      UNEXPECTED_FLAG_PATTERN,
    );
  });

  it('refuses a second root', () => {
    expect(() => PrepareCommand.parse(['app', 'other'])).toThrow(
      UNEXPECTED_SECOND_ROOT_PATTERN,
    );
  });
});

describe('PrepareCommand.run', () => {
  it("prepares with the plugin of the root's Vite config, with that root", async () => {
    const root = await tree({
      'vite.config.mjs': `${HEAD}export default { plugins: [${FAKE_PLUGIN}] };\n`,
    });
    await new PrepareCommand(root).run();
    const config = await prepared(root);
    expect(config.root).toBe(root);
  });

  it('finds the plugin among nested lists, promises and falsy entries', async () => {
    const root = await tree({
      'vite.config.mjs': `${HEAD}export default { plugins: [false, null, [Promise.resolve([${FAKE_PLUGIN}])]] };\n`,
    });
    await new PrepareCommand(root).run();
    const config = await prepared(root);
    expect(config.root).toBe(root);
  });

  it('hands the plugin the rest of the Vite config, such as the build directory', async () => {
    const root = await tree({
      'vite.config.mjs': `${HEAD}export default { build: { outDir: 'out' }, plugins: [${FAKE_PLUGIN}] };\n`,
    });
    await new PrepareCommand(root).run();
    const config = await prepared(root);
    expect(config.build).toEqual({ outDir: 'out' });
  });

  it("uses the config's own root when no root is given", async () => {
    const root = await tree({
      'vite.config.mjs': `${HEAD}export default { root: ${JSON.stringify('PLACEHOLDER')}, plugins: [${FAKE_PLUGIN}] };\n`,
    });
    const module = await tree({});
    await writeFile(
      nodePath.join(root, 'vite.config.mjs'),
      `${HEAD}export default { root: ${JSON.stringify(module)}, plugins: [${FAKE_PLUGIN}] };\n`,
    );
    const here = process.cwd();
    process.chdir(root);
    try {
      await new PrepareCommand().run();
    } finally {
      process.chdir(here);
    }
    const config = await prepared(module);
    expect(config.root).toBe(module);
  });

  it('reads the config file it is given, relative to the current directory', async () => {
    const root = await tree({
      'custom.config.mjs': `${HEAD}export default { plugins: [${FAKE_PLUGIN}] };\n`,
    });
    const here = process.cwd();
    process.chdir(root);
    try {
      await new PrepareCommand(root, 'custom.config.mjs').run();
    } finally {
      process.chdir(here);
    }
    const config = await prepared(root);
    expect(config.root).toBe(root);
  });

  it('fails naming the directory when there is no Vite config', async () => {
    const root = await tree({ 'package.json': '{}' });
    await expect(new PrepareCommand(root).run()).rejects.toThrow(
      NO_CONFIG_PATTERN,
    );
  });

  it('fails when the Vite config has no nuxtModule() plugin', async () => {
    const root = await tree({
      'vite.config.mjs': 'export default { plugins: [] };\n',
    });
    await expect(new PrepareCommand(root).run()).rejects.toThrow(
      NO_PLUGIN_PATTERN,
    );
  });
});
