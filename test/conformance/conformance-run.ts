import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import { copyDirectory } from '../utils/fs.js';
import { Checkout } from './checkout.js';
import { EntrySurface } from './entry-surface.js';
import { ModuleBuilds } from './module-builds.js';
import { OutputComparison } from './output-comparison.js';
import { Shell } from './shell.js';
import { SmokeTest } from './smoke-test.js';
import type { Surface } from './entry-surface.js';
import type { ConformanceModule } from './modules.js';
import type { PluginBuild } from './module-builds.js';
import type { OutputDifferences } from './output-comparison.js';
import type { Scorecard } from './scorecard.js';
import type { SmokeResult } from './smoke-test.js';

/** Everything one run found for a module: the scorecard and the evidence behind it. */
export interface ConformanceResult {
  readonly module: string;
  readonly scorecard: Scorecard;
  readonly build: PluginBuild;
  readonly output?: OutputDifferences;
  readonly surface?: { readonly baseline: Surface; readonly plugin: Surface };
  readonly smoke?: SmokeResult;
}

/** The scorecard of a module whose plugin build failed: nothing else can be compared. */
const UNBUILT: Scorecard = {
  strict: false,
  built: false,
  files: false,
  moduleJson: false,
  runtime: false,
  exports: false,
  types: false,
  smoke: false,
};

/**
 * One module through the whole suite: checked out and installed, built with `@nuxt/module-builder`
 * and with the plugin, the two outputs compared file by file and entry by entry, and the plugin's
 * build installed into a Nuxt app. The result is written to `<reports>/<module>.json`.
 */
export class ConformanceRun {
  /**
   * @param module - The module run.
   * @param work - The directory its clone, snapshots and app live in.
   * @param fixtures - The directory holding the app fixtures, one per module.
   * @param environment - Variables every command runs with (the package managers on `PATH` among them).
   */
  public constructor(
    private readonly module: ConformanceModule,
    private readonly work: string,
    private readonly fixtures: string,
    private readonly environment: Readonly<Record<string, string>>,
  ) {}

  /**
   * Runs every step and writes the result.
   *
   * @param tarball - This package, packed.
   * @param reports - The directory the result is written to.
   * @returns The result.
   * @throws {Error} When a step that is not under test (clone, install, the baseline build) fails.
   */
  public async run(
    tarball: string,
    reports: string,
  ): Promise<ConformanceResult> {
    const base = path.join(this.work, this.module.name);
    const log = path.join(reports, `${this.module.name}.log`);
    await mkdir(base, { recursive: true });
    await mkdir(reports, { recursive: true });
    await rm(log, { force: true });
    const shell = new Shell(log, this.environment);
    const checkout = new Checkout(this.module, path.join(base, 'repo'), shell);
    await checkout.prepare();
    const builds = new ModuleBuilds(this.module, checkout, shell, base);
    await builds.baseline();
    const build = await builds.plugin(tarball);
    const result = build.built
      ? await this.compare(checkout.directory, builds, build, shell)
      : { module: this.module.name, scorecard: UNBUILT, build };
    await writeFile(
      path.join(reports, `${this.module.name}.json`),
      JSON.stringify(result, null, 2),
    );
    return result;
  }

  /**
   * Compares the two builds and runs the smoke app on the plugin's.
   *
   * @param repository - The module's repository.
   * @param builds - The two builds.
   * @param build - How the plugin's build went.
   * @param shell - Runs the smoke app's commands.
   * @returns The result.
   */
  private async compare(
    repository: string,
    builds: ModuleBuilds,
    build: PluginBuild,
    shell: Shell,
  ): Promise<ConformanceResult> {
    const output = await new OutputComparison(
      builds.baselineOutput,
      builds.pluginOutput,
    ).differences();
    const surface = {
      baseline: await this.surfaceOf(repository, builds.baselineOutput),
      plugin: await this.surfaceOf(repository, builds.pluginOutput),
    };
    const smoke = await new SmokeTest(
      this.module.app,
      path.join(this.fixtures, this.module.name),
      path.join(this.work, this.module.name, 'smoke'),
      shell,
    ).run(repository, builds.pluginOutput);
    const scorecard: Scorecard = {
      strict: build.strict,
      built: true,
      files: output.onlyBaseline.length === 0 && output.onlyPlugin.length === 0,
      moduleJson: output.moduleJson,
      runtime:
        output.runtimeDifferent.length === 0 &&
        output.onlyBaseline.every((file) => !file.startsWith('runtime/')) &&
        output.onlyPlugin.every((file) => !file.startsWith('runtime/')),
      exports: isDeepStrictEqual(
        surface.baseline.exports,
        surface.plugin.exports,
      ),
      types: isDeepStrictEqual(surface.baseline.types, surface.plugin.types),
      smoke: smoke.passed,
    };
    return {
      module: this.module.name,
      scorecard,
      build,
      output,
      surface,
      smoke,
    };
  }

  /**
   * The entry surface of a snapshot, read from inside the repository so its dependencies resolve.
   *
   * @param repository - The module's repository.
   * @param snapshot - The output snapshot.
   * @returns Its surface.
   */
  private async surfaceOf(
    repository: string,
    snapshot: string,
  ): Promise<Surface> {
    const output = path.join(repository, 'dist');
    await rm(output, { recursive: true, force: true });
    await copyDirectory(snapshot, output);
    return new EntrySurface(repository).read();
  }
}
