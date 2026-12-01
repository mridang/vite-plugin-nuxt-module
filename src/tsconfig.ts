import path from 'node:path';

import { LIB_TSCONFIG, PROJECT_TSCONFIG } from './defaults.js';
import { exists } from './exists.js';
import type TypeScript from 'typescript';

/** The TypeScript compiler module (the package's own, see `PackageResolver.typescript`). */
export type TS = typeof TypeScript;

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
   * @returns The parsed command line.
   * @throws {Error} When the tsconfig cannot be read.
   */
  public parse(
    ts: TS,
    overrides: TypeScript.CompilerOptions = {},
  ): TypeScript.ParsedCommandLine {
    const parsed = ts.getParsedCommandLineOfConfigFile(this.file, overrides, {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
        throw new Error(
          `cannot read ${this.file}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')}`,
        );
      },
    });
    if (!parsed) {
      throw new Error(`cannot read ${this.file}`);
    }
    return parsed;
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
