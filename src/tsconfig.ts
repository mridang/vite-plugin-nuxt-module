import path from 'node:path';

import { LIB_TSCONFIG, PROJECT_TSCONFIG } from './defaults.js';
import { exists } from './exists.js';
import { isRecord } from './is-record.js';
import type TypeScript from 'typescript';

/** The TypeScript compiler module (the package's own, see `PackageResolver.typescript`). */
export type TS = typeof TypeScript;

/** Compiler options a declaration step hands on over a tsconfig's own. */
type Overrides = Readonly<Record<string, unknown>>;

/** The component files a tsconfig can include beside scripts, as `vue-tsc` reads its `include`. */
const COMPONENT_EXTENSIONS: readonly string[] = ['.vue'];

/** A tsconfig file of the module being built. */
export class Tsconfig {
  /**
   * @param file - The tsconfig's absolute path.
   */
  public constructor(public readonly file: string) {}

  /**
   * The tsconfig a module compiles with: `name` (relative to `root`) when given, else
   * `tsconfig.lib.json`, else `tsconfig.json` in `root`, else the nearest `tsconfig.json` above it
   * (a package in a monorepo that has none of its own is typed by the workspace's).
   *
   * @param root - The package's directory.
   * @param name - The tsconfig the options name, relative to `root`.
   * @returns Its absolute path, or `undefined` when there is none.
   */
  public static async locate(
    root: string,
    name?: string,
  ): Promise<string | undefined> {
    if (name) {
      return path.resolve(root, name);
    }
    const candidates = [LIB_TSCONFIG, PROJECT_TSCONFIG].map((file) =>
      path.resolve(root, file),
    );
    const present = await Promise.all(
      candidates.map(async (file) => exists(file)),
    );
    const own = candidates.find((_, index) => present[index]);
    if (own) {
      return own;
    }
    const depth = path.resolve(root).split(path.sep).length;
    const ancestors = new Set(
      Array.from({ length: depth }, (_, up) =>
        path.resolve(root, ...Array.from({ length: up + 1 }, () => '..')),
      ),
    )
      .values()
      .filter((dir) => dir !== path.dirname(dir))
      .map((dir) => path.join(dir, PROJECT_TSCONFIG))
      .toArray();
    const found = await Promise.all(
      ancestors.map(async (file) => exists(file)),
    );
    return ancestors.find((_, index) => found[index]);
  }

  /**
   * The tsconfig as `tsc -p` reads it: its whole `extends` chain applied, `overrides` on top.
   * Option diagnostics are left in `errors` for the caller (a type check reports them, a
   * transpile does not need to).
   *
   * @param ts - The compiler that reads it.
   * @param overrides - Compiler options over the tsconfig's own.
   * @param extensions - File extensions other than scripts its `include` matches.
   * @returns The parsed command line.
   * @throws {Error} When the tsconfig cannot be read.
   */
  public parse(
    ts: TS,
    overrides: TypeScript.CompilerOptions = {},
    extensions: readonly TypeScript.FileExtensionInfo[] = [],
  ): TypeScript.ParsedCommandLine {
    const parsed = ts.getParsedCommandLineOfConfigFile(
      this.file,
      overrides,
      {
        ...ts.sys,
        onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
          throw new Error(
            `cannot read ${this.file}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')}`,
          );
        },
      },
      undefined,
      undefined,
      extensions,
    );
    if (!parsed) {
      throw new Error(`cannot read ${this.file}`);
    }
    return parsed;
  }

  /**
   * Each of `files` with the tsconfig that types it, the way TypeScript's language service picks
   * one: this tsconfig when it includes the file, else the first project it references (depth
   * first) that does. A file no project includes is typed with this tsconfig. A solution-style
   * tsconfig (`files: []` with `references`, as Nuxt 4 writes) includes nothing itself, so each
   * file goes to the project of its own.
   *
   * @param ts - The compiler that reads the tsconfigs.
   * @param files - Absolute files.
   * @returns Each tsconfig's absolute path, with its files, in the order first met.
   * @throws {Error} When a tsconfig cannot be read.
   */
  public projects(
    ts: TS,
    files: readonly string[],
  ): ReadonlyMap<string, readonly string[]> {
    const projects = this.referenced(ts);
    return Map.groupBy(
      new Set(files.map((file) => path.resolve(file))),
      (file) =>
        projects.find(([, included]) => included.has(file))?.[0] ?? this.file,
    );
  }

  /**
   * `overrides` over this tsconfig's options, as a declaration step hands them on: their `paths`
   * go over the tsconfig's own (made absolute), which they would otherwise replace wholesale, and
   * their `types` join the tsconfig's own, each only when TypeScript resolves it as a type
   * reference under the tsconfig's options (a `typeRoots` elsewhere may not reach it).
   *
   * @param ts - The compiler that reads the tsconfig.
   * @param overrides - Compiler options over the tsconfig's own.
   * @returns The overrides, with the tsconfig's own paths under theirs and its own types first.
   * @throws {Error} When the tsconfig cannot be read.
   */
  public overridden(ts: TS, overrides: Overrides) {
    const { options } = this.parse(ts);
    const { types, ...rest } = overrides;
    const own =
      options.types ?? ts.getAutomaticTypeDirectiveNames(options, ts.sys);
    const added = (Array.isArray(types) ? types : []).filter(
      (name): name is string =>
        typeof name === 'string' &&
        !own.includes(name) &&
        ts.resolveTypeReferenceDirective(name, this.file, options, ts.sys)
          .resolvedTypeReferenceDirective !== undefined,
    );
    return {
      ...rest,
      ...(added.length > 0 ? { types: [...own, ...added] } : {}),
      paths: {
        ...this.absolutePaths(options),
        ...(isRecord(overrides.paths) ? overrides.paths : {}),
      },
    };
  }

  /**
   * This tsconfig and every project it references, depth first, each with the files it includes.
   *
   * @param ts - The compiler that reads the tsconfigs.
   * @returns Each tsconfig's absolute path and its absolute files.
   * @throws {Error} When a tsconfig cannot be read.
   */
  private referenced(
    ts: TS,
  ): readonly (readonly [string, ReadonlySet<string>])[] {
    const { fileNames, projectReferences } = this.parse(
      ts,
      {},
      COMPONENT_EXTENSIONS.map((extension) => ({
        extension,
        isMixedContent: true,
        scriptKind: ts.ScriptKind.Deferred,
      })),
    );
    return [
      [this.file, new Set(fileNames.map((file) => path.resolve(file)))],
      ...(projectReferences ?? []).flatMap((reference) =>
        new Tsconfig(ts.resolveProjectReferencePath(reference)).referenced(ts),
      ),
    ];
  }

  /**
   * The `paths` of parsed compiler `options`, made absolute: against `baseUrl`, else the tsconfig
   * that declares them (inherited ones included), else this tsconfig's directory. Compiler options
   * handed to a declaration step replace `paths` wholesale, so an override that adds paths carries
   * these over.
   *
   * @param options - The parsed compiler options.
   * @returns Each pattern's absolute targets.
   */
  public absolutePaths(
    options: TypeScript.CompilerOptions,
  ): Record<string, string[]> {
    // eslint-disable-next-line @typescript-eslint/no-deprecated, sonarjs/deprecation -- a tsconfig may still set baseUrl, and its paths resolve against it
    const { baseUrl, pathsBasePath, paths } = options;
    const base =
      baseUrl ??
      (typeof pathsBasePath === 'string' ? pathsBasePath : undefined) ??
      path.dirname(this.file);
    return Object.fromEntries(
      Object.entries(paths ?? {}).map(([key, targets]) => [
        key,
        targets.map((target) => path.resolve(base, target)),
      ]),
    );
  }
}
