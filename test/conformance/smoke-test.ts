import { spawn } from 'node:child_process';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import path from 'node:path';
import { setTimeout } from 'node:timers/promises';

import { copyDirectory } from '../utils/fs.js';
import type { SmokeApp } from './modules.js';
import type { Shell } from './shell.js';

/** The Nuxt release every smoke app is built with. */
const NUXT_VERSION = '4.7.0';

/** How long the built app's server may take to answer, in seconds. */
const STARTUP_SECONDS = 60;

/** The manifest fields a published package never carries, dropped from the staged copy. */
const UNPUBLISHED_FIELDS = new Set([
  'scripts',
  'devDependencies',
  'devEngines',
  'pnpm',
  'packageManager',
  'catalog',
  'workspaces',
]);

/** How the smoke app went: whether it built, and the status each route answered with. */
export interface SmokeResult {
  readonly built: boolean;
  readonly statuses: Readonly<Record<string, number>>;
  readonly passed: boolean;
}

/** The packed module: its package name and the tarball. */
interface PackedModule {
  readonly name: string;
  readonly tarball: string;
}

/**
 * Packs a module's plugin build as its package would be published, installs it into a fresh Nuxt
 * app (`apps/<module>`), builds that app, serves it and requests each route.
 */
export class SmokeTest {
  /**
   * @param app - The routes and extra dependencies of the module's app.
   * @param fixture - The app's source directory.
   * @param work - A directory the staged package, tarball and app are written to.
   * @param shell - Runs npm and Nuxt.
   */
  public constructor(
    private readonly app: SmokeApp,
    private readonly fixture: string,
    private readonly work: string,
    private readonly shell: Shell,
  ) {}

  /**
   * Runs the app against `output`, the build of the module in `repository`.
   *
   * @param repository - The module's repository, for its manifest.
   * @param output - The build to install.
   * @returns Whether the app built and each route answered as expected.
   * @throws {Error} When the package cannot be staged or the app's dependencies cannot be installed.
   */
  public async run(repository: string, output: string): Promise<SmokeResult> {
    await rm(this.work, { recursive: true, force: true });
    const packed = await this.pack(repository, output);
    const appDirectory = path.join(this.work, 'app');
    await copyDirectory(this.fixture, appDirectory);
    const dependencies = Object.fromEntries<string>([
      ['nuxt', NUXT_VERSION] as const,
      [packed.name, `file:${packed.tarball}`] as const,
      ...this.app.dependencies.map((specifier): readonly [string, string] => {
        const at = specifier.lastIndexOf('@');
        return [specifier.slice(0, at), specifier.slice(at + 1)];
      }),
    ]);
    await writeFile(
      path.join(appDirectory, 'package.json'),
      JSON.stringify(
        {
          name: 'conformance-app',
          private: true,
          type: 'module',
          dependencies,
        },
        null,
        2,
      ),
    );
    await this.shell.run(
      'npm',
      ['install', '--no-audit', '--no-fund'],
      appDirectory,
    );
    const build = await this.shell.attempt(
      path.join(appDirectory, 'node_modules/.bin/nuxt'),
      ['build'],
      appDirectory,
    );
    if (build.code !== 0) {
      return { built: false, statuses: {}, passed: false };
    }
    const statuses = await this.serve(appDirectory);
    const passed = Object.entries(this.app.routes).every(
      ([route, status]) => statuses[route] === status,
    );
    return { built: true, statuses, passed };
  }

  /**
   * Stages the module's manifest and `output` as its published package and packs it.
   *
   * @param repository - The module's repository.
   * @param output - The build to pack.
   * @returns The package name and the tarball's path.
   * @throws {Error} When the manifest has no name or `npm pack` writes no tarball.
   */
  private async pack(
    repository: string,
    output: string,
  ): Promise<PackedModule> {
    const stage = path.join(this.work, 'package');
    await mkdir(stage, { recursive: true });
    const manifest: unknown = JSON.parse(
      await readFile(path.join(repository, 'package.json'), 'utf8'),
    );
    if (
      typeof manifest !== 'object' ||
      manifest === null ||
      !('name' in manifest)
    ) {
      throw new Error(`${repository}/package.json has no name`);
    }
    const published = Object.fromEntries(
      Object.entries(manifest).filter(([key]) => !UNPUBLISHED_FIELDS.has(key)),
    );
    await writeFile(
      path.join(stage, 'package.json'),
      JSON.stringify(published, null, 2),
    );
    await copyDirectory(output, path.join(stage, 'dist'));
    await this.shell.run(
      'npm',
      ['pack', '--ignore-scripts', '--pack-destination', this.work],
      stage,
    );
    const written = await readdir(this.work);
    const tarball = written.find((file) => file.endsWith('.tgz'));
    if (!tarball) {
      throw new Error(`npm pack wrote no tarball into ${this.work}`);
    }
    return {
      name: String(manifest.name),
      tarball: path.join(this.work, tarball),
    };
  }

  /**
   * Starts the built app's server, waits for it to answer, and requests every route.
   *
   * @param appDirectory - The built app.
   * @returns The status each route answered with (0 when it did not answer).
   */
  private async serve(appDirectory: string): Promise<Record<string, number>> {
    const port = await SmokeTest.freePort();
    const origin = `http://127.0.0.1:${port}`;
    const server = spawn(process.execPath, ['.output/server/index.mjs'], {
      cwd: appDirectory,
      env: {
        ...process.env,
        PORT: String(port),
        HOST: '127.0.0.1',
        NITRO_PORT: String(port),
        NITRO_HOST: '127.0.0.1',
      },
      stdio: 'ignore',
    });
    try {
      await SmokeTest.ready(origin, STARTUP_SECONDS);
      const entries = await Promise.all(
        Object.keys(this.app.routes).map(
          async (route): Promise<readonly [string, number]> => [
            route,
            await SmokeTest.status(`${origin}${route}`),
          ],
        ),
      );
      return Object.fromEntries(entries);
    } finally {
      server.kill();
    }
  }

  /**
   * The status `url` answers with, its body read so the connection closes.
   *
   * @param url - The URL requested.
   * @returns The status, or 0 when nothing answered.
   */
  private static async status(url: string): Promise<number> {
    try {
      const response = await fetch(url);
      await response.arrayBuffer();
      return response.status;
    } catch {
      return 0;
    }
  }

  /**
   * Waits until the server at `origin` answers, up to `seconds`.
   *
   * @param origin - The server's origin.
   * @param seconds - How long to wait.
   * @returns Nothing once it answers, or once the time is up.
   */
  private static async ready(origin: string, seconds: number): Promise<void> {
    for (let attempt = 0; attempt < seconds; attempt += 1) {
      if ((await SmokeTest.status(origin)) !== 0) {
        return;
      }
      await setTimeout(1000);
    }
  }

  /**
   * A TCP port nothing listens on.
   *
   * @returns The port.
   */
  private static async freePort(): Promise<number> {
    return new Promise((resolve, reject) => {
      const probe = createServer();
      probe.on('error', reject);
      probe.listen(0, '127.0.0.1', () => {
        const address = probe.address();
        const port = typeof address === 'object' && address ? address.port : 0;
        probe.close(() => {
          resolve(port);
        });
      });
    });
  }
}
