import { builtinModules } from 'node:module';

import { Matchers } from './matchers.js';
import { PackageManifest } from './package-json.js';
import type { Matcher } from './matchers.js';

/** Node builtins, with and without the `node:` prefix. They stay external: the module runs in Node. */
const BUILTIN_MATCHERS: readonly Matcher[] = [
  /^node:/u,
  ...builtinModules.map((name) => Matchers.forPackage(name)),
];

/** What decides the module build's externals. */
export interface ExternalsOptions {
  /** Extra specifiers to keep external. */
  readonly external?: readonly Matcher[];
  /** Specifiers to inline although declared. */
  readonly bundle?: readonly Matcher[];
}

/**
 * What the module build leaves external: every declared dependency not listed in `bundle`, the
 * package's own name (a self-import resolves to the published entry, never to a stale build
 * inlined into this one), the extra `external` matchers, and the Node builtins.
 */
export class ModuleExternals {
  /**
   * @param manifest - The package's manifest.
   * @param options - The extra externals and the packages to inline.
   */
  public constructor(
    private readonly manifest: PackageManifest,
    private readonly options: ExternalsOptions = {},
  ) {}

  /**
   * The externals of the package at `root`.
   *
   * @param root - The package's directory.
   * @param options - The extra externals and the packages to inline.
   * @returns Its matchers.
   */
  public static async of(
    root: string,
    options: ExternalsOptions = {},
  ): Promise<readonly Matcher[]> {
    return new ModuleExternals(
      await PackageManifest.read(root),
      options,
    ).matchers();
  }

  /**
   * The matchers of every specifier the build leaves external.
   *
   * @returns The matchers.
   */
  public matchers(): readonly Matcher[] {
    const inlined = new Matchers(this.options.bundle ?? []);
    const name = this.manifest.name;
    return [
      ...this.manifest
        .declaredDependencies()
        .filter((dependency) => !inlined.matches(dependency))
        .map((dependency) => Matchers.forPackage(dependency)),
      ...(name && !inlined.matches(name) ? [Matchers.forPackage(name)] : []),
      ...(this.options.external ?? []),
      ...BUILTIN_MATCHERS,
    ];
  }
}
