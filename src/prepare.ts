import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { text } from 'node:stream/consumers';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { AmbientDeclarations } from './ambient-declarations.js';
import { firstFound } from './exists.js';
import { isRecord } from './is-record.js';
import { ModuleCode } from './module-code.js';
import { ModuleDeclarations } from './module-declarations.js';
import { ModuleStub } from './module-stub.js';
import { LEGACY_PREPARE_SCRIPT, PREPARE_SCRIPT } from './prepare-script.js';
import { PreparedTypes } from './prepared-types.js';
import { PackageResolver } from './resolve.js';
import { RootTsconfig } from './root-tsconfig.js';
import { SelfPaths } from './self-paths.js';
import { SourceTypes } from './source-types.js';
import { TsconfigProjects } from './tsconfig-projects.js';
import { UnchangedFiles } from './unchanged-files.js';
import type { TS } from './tsconfig.js';

/** The Nuxt packages `nuxi` comes with, in the order they are looked for. */
const NUXT_PACKAGES: readonly string[] = [
  'nuxt-nightly',
  'nuxt',
  'nuxt3',
  'nuxt-edge',
];

/** The compatibility date both versions of `nuxt-module-build prepare` prepare with. */
const COMPATIBILITY_DATE = '2024-04-03';

/** The Nuxt config `nuxt-module-build prepare` of `@nuxt/module-builder` 1 prepares a module with (the module itself is added on top). */
export const PREPARE_OVERRIDES = {
  compatibilityDate: COMPATIBILITY_DATE,
  typescript: { builder: 'shared' },
  imports: { autoImport: false },
} as const;

/** What the build knows about the module that `@nuxt/module-builder` 2's prepare reads from its config. */
export interface PrepareLayout {
  /** The bundled entries, by output name (absolute, or relative to the root). */
  readonly entries: Readonly<Record<string, string>>;
  /** The output directory, absolute. */
  readonly outDir: string;
  /** The runtime directory, absolute, when the module has one. */
  readonly runtimeDir?: string;
  /** The other directories built file by file, absolute. */
  readonly transpiledDirectories: readonly string[];
}

/** Reports what the prepare warns about. */
export type PrepareWarn = (message: string) => void;

/**
 * `nuxt-module-build prepare` for a module: `nuxi prepare` in its directory with the module
 * installed, which writes its types into the build directory (`.nuxt`) the module's tsconfig
 * reads. It runs in a child process so Nuxt's globals and open handles never reach the build.
 *
 * Which `nuxt-module-build prepare` it does depends on the module's own `tsconfig.json`:
 *
 * - One with project `references` (the layout `@nuxt/module-builder` 2 documents: `"files": []`
 *   and references to `.nuxt/tsconfig.app.json`, `.nuxt/tsconfig.node.json`,
 *   `.nuxt/tsconfig.server.json` and `.nuxt/tsconfig.shared.json`) is prepared as
 *   `@nuxt/module-builder` 2.0.0-alpha.2 prepares it: the module is installed from its sources,
 *   each part types module code as an app that installs the module sees it, and the declarations
 *   of module code are written to `.nuxt/module-builder`.
 * - Any other is prepared as `@nuxt/module-builder` 1 prepares it, with a stub standing in for
 *   the built module while it runs. Each other Nuxt root the tsconfig extends (`nuxtRoots`) is
 *   prepared first, without the module, since its own config installs what it needs.
 */
export class ModulePreparation {
  /**
   * @param root - The module's directory.
   * @param moduleEntry - The module's source file, relative to `root`.
   * @param output - Where the built module is written (absolute): a stub stands in for it while
   *   a `@nuxt/module-builder` 1 prepare runs, when no build is there yet (see {@link ModuleStub}).
   * @param nuxtRoots - The other directories (absolute) whose `.nuxt` the tsconfig extends, each
   *   prepared before the module's own root.
   * @param layout - The module's entries and directories, which a `@nuxt/module-builder` 2
   *   prepare maps the package's subpaths to and declares (by default only the module entry).
   * @param warn - Reports declarations of module code that could not be written.
   */
  public constructor(
    private readonly root: string,
    private readonly moduleEntry: string,
    private readonly output?: string,
    private readonly nuxtRoots: readonly string[] = [],
    private readonly layout?: PrepareLayout,
    private readonly warn: PrepareWarn = ModulePreparation.consoleWarn,
  ) {}

  /**
   * Prepares the module. A file of `.nuxt` that is written again with the text it had keeps its
   * modification time, so preparing twice leaves the second run's files as they were.
   *
   * @returns Nothing once `nuxi prepare` succeeded.
   * @throws {Error} When Nuxt is not installed or the prepare fails, with its output.
   */
  public async run(): Promise<void> {
    const unchanged = await UnchangedFiles.capture(
      [this.root, ...this.nuxtRoots].map((directory) =>
        path.join(directory, '.nuxt'),
      ),
    );
    try {
      await this.prepare();
    } finally {
      await unchanged.restore();
    }
  }

  /**
   * Prepares the module, which {@link ModulePreparation.run} wraps so that files written the
   * same keep their times.
   *
   * @returns Nothing once `nuxi prepare` succeeded.
   * @throws {Error} When Nuxt is not installed or the prepare fails, with its output.
   */
  private async prepare(): Promise<void> {
    const cli = await this.cli();
    if (!cli) {
      throw new Error(
        `nuxtModule: prepare needs \`nuxt\` (or \`@nuxt/cli\`) installed in ${this.root}`,
      );
    }
    const ts = await new PackageResolver(this.root).anyTypeScript();
    if (RootTsconfig.hasReferences(ts, this.root)) {
      await this.prepareReferences(cli, ts);
      return;
    }
    const stub = this.output
      ? new ModuleStub(
          this.root,
          path.resolve(this.root, this.moduleEntry),
          this.output,
        )
      : undefined;
    const stubbed = (await stub?.write()) ?? false;
    try {
      await this.nuxtRoots.reduce<Promise<void>>(
        async (previous, directory) => {
          await previous;
          return this.legacy(cli, directory, undefined);
        },
        Promise.resolve(),
      );
      await this.legacy(
        cli,
        this.root,
        path.resolve(this.root, this.moduleEntry),
      );
    } finally {
      if (stubbed) {
        await stub?.remove();
      }
    }
  }

  /**
   * The default reporter: the console, where a build prints what it reports.
   *
   * @param message - The warning.
   * @returns Nothing.
   */
  private static consoleWarn(this: void, message: string): void {
    console.warn(message);
  }

  /**
   * `nuxt-module-build prepare` of `@nuxt/module-builder` 2.0.0-alpha.2, for a module whose
   * tsconfig references the parts Nuxt generates.
   *
   * @param cli - The `@nuxt/cli` entry to run.
   * @param ts - The compiler.
   * @returns Nothing once `.nuxt` is written.
   * @throws {Error} When the prepare fails, with its output.
   */
  private async prepareReferences(cli: string, ts: TS): Promise<void> {
    const { root, layout, moduleEntry } = this;
    const manifest = await ModulePreparation.manifest(root);
    const name =
      typeof manifest.name === 'string' && manifest.name
        ? manifest.name
        : undefined;
    const entryPath = path.resolve(root, moduleEntry);
    const entries = { ...layout?.entries, module: entryPath };
    const outDir = layout?.outDir ?? path.resolve(root, 'dist');
    const runtimeDirectories = [
      layout?.runtimeDir ?? path.resolve(root, 'src/runtime'),
      ...(layout?.transpiledDirectories ?? []),
    ];
    const rootConfig = RootTsconfig.read(ts, root);
    const ambient = await AmbientDeclarations.scan(root, [
      ...runtimeDirectories,
      ...(rootConfig.exclude ?? []),
      outDir,
    ]);
    const selfPaths = SelfPaths.of(root, manifest, outDir, entries);
    const sourceTypesDir = path.join(root, '.nuxt/module-builder');
    const nodeAppEntry = path.join(root, '.nuxt/nuxt.module.d.ts');
    const declarationsDir = path.join(sourceTypesDir, 'declarations');
    const ownTypes = path.join(declarationsDir, 'types.d.mts');
    const own = name
      ? await SelfPaths.declarations(
          root,
          declarationsDir,
          name,
          selfPaths,
          runtimeDirectories,
        )
      : { paths: {}, sources: [] };
    const compilerOptions = Object.fromEntries(
      Object.entries(rootConfig.compilerOptions).filter(
        ([key]) => !ROOT_PATH_OPTIONS.has(key),
      ),
    );
    const { perContext } = await this.nuxiReferences(cli, {
      cwd: root,
      name,
      entryPath,
      entryUrl: pathToFileURL(entryPath).href,
      jiti: await ModulePreparation.fileUrl(ModuleStub.jiti(root)),
      kit: name
        ? await ModulePreparation.fileUrl(ModulePreparation.kit(root))
        : undefined,
      runtimeDirs: runtimeDirectories,
      ownPaths: own.paths,
      ownTypes,
      sourceTypesDir,
      nodeAppEntry,
      ambient: {
        globals: ambient.globals,
        augmentations: ambient.augmentations,
      },
      rootExclude: rootConfig.exclude,
      rootReferences: rootConfig.references,
      compilerOptions,
      compatibilityDate: COMPATIBILITY_DATE,
    });
    await SourceTypes.write(sourceTypesDir, entryPath);
    if (perContext && rootConfig.references) {
      await PreparedTypes.writeNodeAppDeclarations(
        path.join(root, '.nuxt'),
        nodeAppEntry,
      );
    }
    await PreparedTypes.writeCompatibilityTsconfig(
      path.join(root, '.nuxt/tsconfig.json'),
      root,
      { ownPaths: own.paths, ownTypes, entryPath, ambient: ambient.globals },
    );
    if (name && perContext) {
      await this.declare(ts, {
        entryPath,
        declarationsDir,
        roots: [
          ...(runtimeDirectories.some((dir) =>
            ModuleCode.isInside(dir, entryPath),
          )
            ? []
            : [entryPath]),
          ...own.sources,
        ],
        selfPaths,
      });
    }
  }

  /**
   * Writes the declarations of module code into `.nuxt/module-builder/declarations`, warning
   * about the files that could not be declared.
   *
   * @param ts - The compiler.
   * @param input - The module's entry, where to write, the files to start from and its paths.
   * @param input.entryPath - The module's source entry.
   * @param input.declarationsDir - Where the declarations are written.
   * @param input.roots - The files to start from.
   * @param input.selfPaths - The paths mapping the package to its sources.
   * @returns Nothing once written.
   */
  private async declare(
    ts: TS,
    input: {
      readonly entryPath: string;
      readonly declarationsDir: string;
      readonly roots: readonly string[];
      readonly selfPaths: Readonly<Record<string, readonly string[]>>;
    },
  ): Promise<void> {
    const { root } = this;
    const projects = await TsconfigProjects.read(ts, root);
    const found = projects.resolve(input.entryPath);
    const project =
      found && found !== projects.root
        ? found
        : TsconfigProjects.parse(
            ts,
            path.join(root, '.nuxt/tsconfig.node.json'),
            false,
          );
    const errors = await new ModuleDeclarations(
      ts,
      root,
      input.declarationsDir,
    ).write({
      project,
      entry: input.entryPath,
      roots: input.roots,
      paths: input.selfPaths,
      imports: await ModuleDeclarations.dependencyImports(root, projects),
    });
    if (errors.length > 0) {
      this.warn(
        [
          'nuxtModule: declarations of module code, which the module’s own app, server and shared type checks read for its package name, could not be generated for every file. The other declarations were written.',
          ...errors,
          ...ModuleDeclarations.sources(root, errors).map(
            (source) => `  at ${source}`,
          ),
        ].join('\n'),
      );
    }
  }

  /**
   * Runs the `@nuxt/module-builder` 2 prepare script.
   *
   * @param cli - The `@nuxt/cli` entry.
   * @param input - What the script reads.
   * @returns What it reports back: whether Nuxt generated per-context parts.
   * @throws {Error} When the prepare fails, with its output.
   */
  private async nuxiReferences(
    cli: string,
    input: Readonly<Record<string, unknown>>,
  ): Promise<{ readonly perContext: boolean }> {
    const work = await mkdtemp(path.join(tmpdir(), 'nuxt-module-prepare-'));
    const result = path.join(work, 'result.json');
    try {
      await this.spawn(this.root, PREPARE_SCRIPT, {
        ...input,
        cli: pathToFileURL(cli).href,
        result,
      });
      const reported: unknown = JSON.parse(await readFile(result, 'utf8'));
      return {
        perContext: isRecord(reported) && reported.perContext === true,
      };
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  }

  /**
   * Runs the `@nuxt/module-builder` 1 prepare for `directory`.
   *
   * @param cli - The `@nuxt/cli` entry to run.
   * @param directory - The Nuxt root to prepare (absolute).
   * @param module - The module to install in it, when it is the module's own root.
   * @returns Nothing once it succeeded.
   * @throws {Error} When the prepare fails, with its output.
   */
  private async legacy(
    cli: string,
    directory: string,
    module: string | undefined,
  ): Promise<void> {
    await this.spawn(directory, LEGACY_PREPARE_SCRIPT, {
      cli: pathToFileURL(cli).href,
      root: directory,
      module,
      overrides: PREPARE_OVERRIDES,
    });
  }

  /**
   * Runs a prepare script in a child process in `directory`.
   *
   * @param directory - The working directory.
   * @param script - The script.
   * @param input - What it reads from `NUXT_MODULE_PREPARE`.
   * @returns Nothing once it succeeded.
   * @throws {Error} When it fails, with its output.
   */
  private async spawn(
    directory: string,
    script: string,
    input: Readonly<Record<string, unknown>>,
  ): Promise<void> {
    const child = spawn(
      process.execPath,
      ['--input-type=module', '-e', script],
      {
        cwd: directory,
        env: { ...process.env, NUXT_MODULE_PREPARE: JSON.stringify(input) },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    const closed = once(child, 'close');
    const [stdout, stderr] = await Promise.all([
      text(child.stdout),
      text(child.stderr),
    ]);
    const closedWith: readonly unknown[] = await closed;
    const exit = closedWith.at(0);
    const code = typeof exit === 'number' ? exit : 1;
    if (code !== 0) {
      throw new Error(
        `nuxtModule: preparing ${directory} failed\n${stdout}${stderr}`,
      );
    }
  }

  /**
   * `@nuxt/cli` (`nuxi`): the copy the installed Nuxt comes with, else the module's own.
   *
   * @returns Its entry, when it is installed.
   */
  private async cli(): Promise<string | undefined> {
    return ModulePreparation.viaNuxt(this.root, async (resolver) =>
      resolver.find('@nuxt/cli'),
    );
  }

  /**
   * `@nuxt/kit`, whose `useNuxt` the prepare reads the Nuxt instance with: the module's own, else
   * the copy the installed Nuxt comes with.
   *
   * @param root - The module root.
   * @returns Its entry, when it is installed.
   */
  private static async kit(root: string): Promise<string | undefined> {
    return (
      (await new PackageResolver(root).find('@nuxt/kit')) ??
      ModulePreparation.viaNuxt(root, async (resolver) =>
        resolver.find('@nuxt/kit'),
      )
    );
  }

  /**
   * A package as the installed Nuxt resolves it, else as the module resolves it.
   *
   * @param root - The module root.
   * @param lookup - Finds the package from a resolver.
   * @returns Its entry, when it is installed.
   */
  private static async viaNuxt(
    root: string,
    lookup: (resolver: PackageResolver) => Promise<string | undefined>,
  ): Promise<string | undefined> {
    const resolver = new PackageResolver(root);
    const viaNuxt = await firstFound(NUXT_PACKAGES, async (name) => {
      const nuxt = await resolver.realDirectory(name);
      return nuxt ? lookup(new PackageResolver(nuxt)) : undefined;
    });
    return viaNuxt ?? lookup(resolver);
  }

  /**
   * The file URL of a path, when there is one.
   *
   * @param file - The path.
   * @returns Its URL.
   */
  private static async fileUrl(
    file: Promise<string | undefined>,
  ): Promise<string | undefined> {
    const found = await file;
    return found === undefined ? undefined : pathToFileURL(found).href;
  }

  /**
   * The module's `package.json`.
   *
   * @param root - The module root.
   * @returns Its fields, empty when it cannot be read.
   */
  private static async manifest(
    root: string,
  ): Promise<Readonly<Record<string, unknown>>> {
    const parsed: unknown = JSON.parse(
      await readFile(path.join(root, 'package.json'), 'utf8').catch(() => '{}'),
    );
    return isRecord(parsed) ? parsed : {};
  }
}

/** The compiler options of the root tsconfig that hold paths, which the parts Nuxt generates keep their own of. */
const ROOT_PATH_OPTIONS: ReadonlySet<string> = new Set([
  'paths',
  'baseUrl',
  'rootDir',
  'rootDirs',
  'outDir',
  'outFile',
  'declarationDir',
  'typeRoots',
  'tsBuildInfoFile',
]);
