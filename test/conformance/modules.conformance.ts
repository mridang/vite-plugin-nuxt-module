/**
 * The conformance suite: each module of `modules.ts` is cloned at its release tag, built with its
 * own `@nuxt/module-builder` and with this plugin, and the two builds compared (see
 * `scorecard.ts`). A module fails only when a check `expectations.json` records as passing no
 * longer passes, so the suite gates on regressions while the plugin works towards full parity.
 * `CONFORMANCE_MODULES` (comma-separated names) picks the modules to run; every report and log is
 * written to `.out/conformance/`.
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeAll, describe, expect, it } from '@jest/globals';

import { packModule, run } from '../contract/harness.js';
import { PACKAGE_ROOT } from '../contract/paths.js';
import { ConformanceRun } from './conformance-run.js';
import { CONFORMANCE_MODULES } from './modules.js';
import { parseExpectations, ScorecardGate } from './scorecard.js';
import type { Scorecard } from './scorecard.js';

const HOUR = 60 * 60 * 1000;
const TGZ_PATTERN = /\.tgz$/u;
const PACKAGE_MANAGERS: readonly string[] = ['pnpm@11', 'yarn@1'];
const selected = new Set(
  (process.env.CONFORMANCE_MODULES ?? '').split(',').filter(Boolean),
);
const modules = CONFORMANCE_MODULES.filter(
  (module) => selected.size === 0 || selected.has(module.name),
);
const work =
  process.env.CONFORMANCE_WORKDIR ??
  path.join(tmpdir(), 'vite-plugin-nuxt-module-conformance');
const reports = path.join(PACKAGE_ROOT, '.out', 'conformance');
const tools = path.join(work, 'tools');
const userConfig = path.join(work, 'npmrc');
const environment = {
  PATH: `${path.join(tools, 'node_modules/.bin')}${path.delimiter}${process.env.PATH ?? ''}`,
  CI: '1',
  NPM_CONFIG_USERCONFIG: userConfig,
  NUXT_TELEMETRY_DISABLED: '1',
};

describe('conformance with @nuxt/module-builder', () => {
  let tarball = '';
  let expectations: ReadonlyMap<string, Scorecard> = new Map();

  beforeAll(async () => {
    await rm(path.join(work, 'tarball'), { recursive: true, force: true });
    await mkdir(tools, { recursive: true });
    await writeFile(userConfig, '');
    await run(
      'npm',
      ['install', '--prefix', tools, '--no-save', ...PACKAGE_MANAGERS],
      { cwd: PACKAGE_ROOT },
    );
    await run('npm', ['run', 'build'], { cwd: PACKAGE_ROOT });
    const packed = await packModule(PACKAGE_ROOT, path.join(work, 'tarball'));
    const digest = createHash('sha256')
      .update(await readFile(packed))
      .digest('hex')
      .slice(0, 12);
    tarball = packed.replace(TGZ_PATTERN, `-${digest}.tgz`);
    await rename(packed, tarball);
    expectations = parseExpectations(
      await readFile(
        path.join(PACKAGE_ROOT, 'test/conformance/expectations.json'),
        'utf8',
      ),
    );
  }, HOUR);

  it.each(modules)(
    '$name keeps every check its expectation records',
    async (module) => {
      const result = await new ConformanceRun(
        module,
        work,
        path.join(PACKAGE_ROOT, 'test/conformance/apps'),
        environment,
      ).run(tarball, reports);
      const expected = expectations.get(module.name);
      if (!expected) {
        throw new Error(`expectations.json has no entry for ${module.name}`);
      }
      const gate = new ScorecardGate(result.scorecard, expected);
      process.stdout.write(`${gate.summary(module.name)}\n`);
      expect(gate.regressions()).toEqual([]);
    },
    HOUR,
  );
});
