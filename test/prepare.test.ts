import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import nodePath from 'node:path';
import { afterEach, describe, expect, it } from '@jest/globals';

import { ModulePreparation, PREPARE_OVERRIDES } from '../src/prepare.js';
import { isRecord } from '../src/is-record.js';
import {
  REFERENCES_TSCONFIG,
  referencesModule,
} from './utils/references-module.js';
import { modifiedAt, pathExists } from './utils/fs.js';

const INSTALLED_IN_PATTERN = /installed in/u;
const MODULE_SETUP_FAILED_PATTERN = /module setup failed/u;

const directories: string[] = [];
async function tree(files: Record<string, string>): Promise<string> {
  const root = await realpath(
    await mkdtemp(nodePath.join(tmpdir(), 'nuxt-prepare-test-')),
  );
  directories.push(root);
  for (const [path, content] of Object.entries(files)) {
    await mkdir(nodePath.dirname(nodePath.join(root, path)), {
      recursive: true,
    });
    await writeFile(nodePath.join(root, path), content);
  }
  return root;
}
afterEach(async () => {
  for (const d of directories.splice(0)) {
    await rm(d, { recursive: true, force: true });
  }
});

/** A fake `@nuxt/cli` at `dir` that records how `prepare` was run (as `name`) and writes what it would. */
function fakeCli(dir: string, name: string, body = '') {
  return {
    [`${dir}/package.json`]: JSON.stringify({
      name: '@nuxt/cli',
      type: 'module',
      exports: { '.': './index.mjs' },
    }),
    [`${dir}/index.mjs`]: [
      'import { mkdir, writeFile } from "node:fs/promises";',
      'import { join } from "node:path";',
      'export async function runCommand(command, [cwd], { overrides }) {',
      body,
      `  await writeFile(join(cwd, "loaded.json"), JSON.stringify({ cli: ${JSON.stringify(name)}, command, cwd, overrides, modules: overrides.modules.map((m) => typeof m) }));`,
      "  await mkdir(join(cwd, '.nuxt'), { recursive: true });",
      "  await writeFile(join(cwd, '.nuxt/tsconfig.json'), '{}');",
      '}',
    ].join('\n'),
  };
}

/** A fake `jiti`, which the stub imports. */
const fakeJiti = {
  'node_modules/jiti/package.json': JSON.stringify({
    name: 'jiti',
    type: 'module',
    exports: { '.': './index.mjs' },
  }),
  'node_modules/jiti/index.mjs':
    'export const createJiti = () => ({ import: async () => ({}) });\n',
};

/** What the fake nuxi recorded about the run it was asked to do. */
interface LoadedState {
  cli: string;
  command: unknown;
  cwd: string;
  overrides: { modules: unknown[] };
  modules: string[];
}

/** Whether a parsed `loaded.json` has the shape of {@link LoadedState}. */
function isLoadedState(value: unknown): value is LoadedState {
  if (!isRecord(value) || !isRecord(value.overrides)) {
    return false;
  }
  return (
    typeof value.cli === 'string' &&
    typeof value.cwd === 'string' &&
    Array.isArray(value.modules) &&
    Array.isArray(value.overrides.modules)
  );
}

const loaded = async (root: string): Promise<LoadedState> => {
  const state: unknown = JSON.parse(
    await readFile(nodePath.join(root, 'loaded.json'), 'utf8'),
  );
  if (!isLoadedState(state)) {
    throw new TypeError(
      'the fake nuxi recorded a state of an unexpected shape',
    );
  }
  return state;
};

describe('ModulePreparation.run', () => {
  it("writes the module's .nuxt types", async () => {
    const root = await tree({
      'package.json': '{}',
      ...fakeCli('node_modules/@nuxt/cli', 'own'),
    });
    await new ModulePreparation(root, 'src/module.ts').run();
    expect(
      await readFile(nodePath.join(root, '.nuxt/tsconfig.json'), 'utf8'),
    ).toBe('{}');
  }, 30_000);

  it("runs nuxi prepare in the module with nuxt-module-build's overrides", async () => {
    const root = await tree({
      'package.json': '{}',
      ...fakeCli('node_modules/@nuxt/cli', 'own'),
    });
    await new ModulePreparation(root, 'src/module.ts').run();
    const { command, cwd, overrides } = await loaded(root);
    expect([command, cwd, { ...overrides, modules: null }]).toEqual([
      'prepare',
      root,
      { ...PREPARE_OVERRIDES, modules: null },
    ]);
  }, 30_000);

  it('installs the module itself, plus a hook that writes every app template', async () => {
    const root = await tree({
      'package.json': '{}',
      ...fakeCli('node_modules/@nuxt/cli', 'own'),
    });
    await new ModulePreparation(root, 'src/module.ts').run();
    const { overrides, modules } = await loaded(root);
    expect([overrides.modules[0], modules]).toEqual([
      nodePath.join(root, 'src/module.ts'),
      ['string', 'function'],
    ]);
  }, 30_000);

  it('runs the nuxi the installed nuxt comes with', async () => {
    const root = await tree({
      'package.json': '{}',
      'node_modules/nuxt/package.json': JSON.stringify({ name: 'nuxt' }),
      ...fakeCli('node_modules/nuxt/node_modules/@nuxt/cli', "nuxt's"),
      ...fakeCli('node_modules/@nuxt/cli', 'own'),
    });
    await new ModulePreparation(root, 'src/module.ts').run();
    const state = await loaded(root);
    expect(state.cli).toBe("nuxt's");
  }, 30_000);

  it('fails naming what to install without nuxi', async () => {
    const root = await tree({ 'package.json': '{}' });
    await expect(
      new ModulePreparation(root, 'src/module.ts').run(),
    ).rejects.toThrow(INSTALLED_IN_PATTERN);
  });

  it("fails with Nuxt's output when the module cannot be loaded", async () => {
    const root = await tree({
      'package.json': '{}',
      ...fakeCli(
        'node_modules/@nuxt/cli',
        'own',
        '  throw new Error("module setup failed");',
      ),
    });
    await expect(
      new ModulePreparation(root, 'src/module.ts').run(),
    ).rejects.toThrow(MODULE_SETUP_FAILED_PATTERN);
  }, 30_000);

  it('stands a stub in for the built module while preparing, then removes it', async () => {
    const root = await tree({
      'package.json': '{}',
      ...fakeJiti,
      ...fakeCli(
        'node_modules/@nuxt/cli',
        'own',
        '  const { existsSync } = await import("node:fs");\n  await writeFile(join(cwd, "stubbed.json"), JSON.stringify(existsSync(join(cwd, "dist/module.mjs"))));',
      ),
    });
    await new ModulePreparation(
      root,
      'src/module.ts',
      nodePath.join(root, 'dist/module.mjs'),
    ).run();
    expect([
      JSON.parse(await readFile(nodePath.join(root, 'stubbed.json'), 'utf8')),
      await pathExists(nodePath.join(root, 'dist/module.mjs')),
    ]).toEqual([true, false]);
  }, 30_000);

  it('prepares each other Nuxt root the tsconfig extends, without the module, then the module', async () => {
    const root = await tree({
      'package.json': '{}',
      'playground/package.json': '{}',
      ...fakeCli('node_modules/@nuxt/cli', 'own'),
    });
    const playground = nodePath.join(root, 'playground');
    await new ModulePreparation(root, 'src/module.ts', undefined, [
      playground,
    ]).run();
    const state = await loaded(playground);
    expect([
      await pathExists(nodePath.join(playground, '.nuxt/tsconfig.json')),
      state.cwd,
      state.modules,
    ]).toEqual([true, playground, ['function']]);
  }, 30_000);

  it('leaves a build that is already there as it is', async () => {
    const root = await tree({
      'package.json': '{}',
      'dist/module.mjs': 'export default "built";\n',
      ...fakeCli('node_modules/@nuxt/cli', 'own'),
    });
    await new ModulePreparation(
      root,
      'src/module.ts',
      nodePath.join(root, 'dist/module.mjs'),
    ).run();
    expect(await readFile(nodePath.join(root, 'dist/module.mjs'), 'utf8')).toBe(
      'export default "built";\n',
    );
  }, 30_000);
});

describe('ModulePreparation.run twice', () => {
  const OLD = 1_000_000_000;

  it('leaves a file it wrote the same text to with its time', async () => {
    const root = await tree({
      'package.json': '{}',
      ...fakeCli('node_modules/@nuxt/cli', 'own'),
    });
    const file = nodePath.join(root, '.nuxt/tsconfig.json');
    await new ModulePreparation(root, 'src/module.ts').run();
    await utimes(file, OLD, OLD);
    await new ModulePreparation(root, 'src/module.ts').run();
    expect(await modifiedAt(file)).toBe(OLD * 1000);
  }, 30_000);

  it('gives a file it wrote other text the time of the write', async () => {
    const root = await tree({
      'package.json': '{}',
      ...fakeCli('node_modules/@nuxt/cli', 'own'),
    });
    const file = nodePath.join(root, '.nuxt/tsconfig.json');
    await new ModulePreparation(root, 'src/module.ts').run();
    await writeFile(file, '{"stale":true}');
    await utimes(file, OLD, OLD);
    await new ModulePreparation(root, 'src/module.ts').run();
    expect(await modifiedAt(file)).toBeGreaterThan(OLD * 1000);
  }, 30_000);

  it('keeps the times of the other roots it prepares as well', async () => {
    const root = await tree({
      'package.json': '{}',
      'playground/nuxt.config.ts': 'export default {};',
      ...fakeCli('node_modules/@nuxt/cli', 'own'),
    });
    const playground = nodePath.join(root, 'playground');
    const file = nodePath.join(playground, '.nuxt/tsconfig.json');
    const prepare = async (): Promise<void> =>
      new ModulePreparation(root, 'src/module.ts', undefined, [
        playground,
      ]).run();
    await prepare();
    await utimes(file, OLD, OLD);
    await prepare();
    expect(await modifiedAt(file)).toBe(OLD * 1000);
  }, 30_000);
});

describe('ModulePreparation.run with a tsconfig that references the parts', () => {
  it("runs nuxi prepare with nuxt-module-build 2's overrides", async () => {
    const root = await tree({
      'package.json': JSON.stringify({ name: 'mod' }),
      'tsconfig.json': REFERENCES_TSCONFIG,
      'src/module.ts': 'export default {};\n',
      ...fakeJiti,
      ...fakeCli('node_modules/@nuxt/cli', 'own'),
    });
    await new ModulePreparation(root, 'src/module.ts').run();
    const { overrides, modules } = await loaded(root);
    expect([
      overrides.buildDir,
      overrides.typesDir,
      overrides.compatibilityDate,
      overrides.typescript,
      overrides.imports,
      modules,
    ]).toEqual([
      nodePath.join(root, '.nuxt'),
      nodePath.join(root, '.nuxt'),
      PREPARE_OVERRIDES.compatibilityDate,
      {
        builder: 'shared',
        tsConfig: { exclude: [nodePath.join(root, 'dist')] },
      },
      { autoImport: false },
      ['object', 'function'],
    ]);
  }, 30_000);

  it("writes module-builder's types over the module's sources", async () => {
    const root = await tree({
      'package.json': JSON.stringify({ name: 'mod' }),
      'tsconfig.json': REFERENCES_TSCONFIG,
      'src/module.ts': 'export default {};\n',
      ...fakeJiti,
      ...fakeCli('node_modules/@nuxt/cli', 'own'),
    });
    await new ModulePreparation(root, 'src/module.ts').run();
    expect(
      await readFile(
        nodePath.join(root, '.nuxt/module-builder/module.d.mts'),
        'utf8',
      ),
    ).toBe(
      "export * from '../../src/module.js'\nexport { default } from '../../src/module.js'\n",
    );
  }, 30_000);

  it('installs the module from its sources, with no stub for the build', async () => {
    const root = await tree({
      'package.json': JSON.stringify({ name: 'mod' }),
      'tsconfig.json': REFERENCES_TSCONFIG,
      'src/module.ts': 'export default {};\n',
      ...fakeJiti,
      ...fakeCli(
        'node_modules/@nuxt/cli',
        'own',
        '  const { existsSync } = await import("node:fs");\n  await writeFile(join(cwd, "stubbed.json"), JSON.stringify(existsSync(join(cwd, "dist/module.mjs"))));',
      ),
    });
    await new ModulePreparation(
      root,
      'src/module.ts',
      nodePath.join(root, 'dist/module.mjs'),
    ).run();
    expect(
      JSON.parse(await readFile(nodePath.join(root, 'stubbed.json'), 'utf8')),
    ).toBe(false);
  }, 30_000);

  it("fails with Nuxt's output when the prepare fails", async () => {
    const root = await tree({
      'package.json': JSON.stringify({ name: 'mod' }),
      'tsconfig.json': REFERENCES_TSCONFIG,
      'src/module.ts': 'export default {};\n',
      ...fakeJiti,
      ...fakeCli(
        'node_modules/@nuxt/cli',
        'own',
        '  throw new Error("module setup failed");',
      ),
    });
    await expect(
      new ModulePreparation(root, 'src/module.ts').run(),
    ).rejects.toThrow(MODULE_SETUP_FAILED_PATTERN);
  }, 30_000);
});

describe('ModulePreparation.run on a real Nuxt', () => {
  it('writes the .nuxt that nuxt-module-build 2 prepare writes', async () => {
    const root = await referencesModule();
    await new ModulePreparation(root, 'src/module.ts').run();
    const compilerOptions = async (
      file: string,
    ): Promise<Record<string, unknown>> => {
      const config: unknown = JSON.parse(
        await readFile(nodePath.join(root, '.nuxt', file), 'utf8'),
      );
      return isRecord(config) && isRecord(config.compilerOptions)
        ? config.compilerOptions
        : {};
    };
    const node = await compilerOptions('tsconfig.node.json');
    const app = await compilerOptions('tsconfig.app.json');
    const paths = (
      options: Record<string, unknown>,
    ): Record<string, unknown> =>
      isRecord(options.paths) ? options.paths : {};
    expect([
      node.erasableSyntaxOnly,
      paths(node)['#imports'],
      paths(app)['references-module'],
      paths(app)['references-module/server'],
      await pathExists(nodePath.join(root, '.nuxt/nuxt.module.d.ts')),
      await pathExists(
        nodePath.join(
          root,
          '.nuxt/module-builder/declarations/src/module.d.ts',
        ),
      ),
      await pathExists(
        nodePath.join(
          root,
          '.nuxt/module-builder/declarations/src/server.d.ts',
        ),
      ),
      await readFile(nodePath.join(root, '.nuxt/nuxt.d.ts'), 'utf8').then(
        (dts) => dts.includes('references-module'),
      ),
    ]).toEqual([
      true,
      ['./imports'],
      ['./module-builder/declarations/types.d.mts'],
      ['./module-builder/declarations/src/server.d.ts'],
      true,
      true,
      true,
      false,
    ]);
  }, 180_000);
});
