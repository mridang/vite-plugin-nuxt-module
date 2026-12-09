import path from 'node:path';

import { isRecord } from './is-record.js';
import { ModuleCode, SCRIPT_PATTERN } from './module-code.js';

/** The fields of `package.json` that `publishConfig` replaces when the package is packed. */
const PUBLISH_CONFIG_FIELDS: readonly string[] = [
  'bin',
  'browser',
  'exports',
  'imports',
  'main',
  'module',
  'types',
  'typings',
  'typesVersions',
];

/** The extension of a file in the output directory, declarations included. */
const OUTPUT_EXTENSION_PATTERN = /(?:\.d)?\.[cm]?[jt]s$/u;
/** The extension of a source script. */
const SOURCE_EXTENSION_PATTERN = /\.[cm]?[jt]sx?$/u;
/** The extension of a source script, with its format (`m`, `c` or none). */
const SCRIPT_FORMAT_PATTERN = /\.([cm]?)[jt]sx?$/u;

/** TypeScript `paths`: each alias and its absolute targets. */
export type PathMap = Readonly<Record<string, readonly string[]>>;

/** The `paths` that map the module's package to declarations of its code, and the sources of its subpaths. */
export interface OwnPaths {
  readonly paths: PathMap;
  readonly sources: readonly string[];
}

/**
 * The paths that resolve a module's own package name and its subpaths to the module's sources, as
 * `@nuxt/module-builder` 2 maps them before the module is built.
 */
export class SelfPaths {
  /**
   * The `paths` that resolve the package's name to `src/module` and each subpath its `exports`
   * point into `outDir` to the source of the bundled entry written there (each without extension).
   *
   * @param root - The module root.
   * @param manifest - The parsed `package.json`.
   * @param outDir - The output directory, absolute.
   * @param entries - The bundled entries, by output name, relative to `root`.
   * @returns The paths.
   */
  public static of(
    root: string,
    manifest: Readonly<Record<string, unknown>>,
    outDir: string,
    entries: Readonly<Record<string, string>>,
  ): PathMap {
    const { name } = manifest;
    if (typeof name !== 'string' || !name) {
      return {};
    }
    const own = [name, [path.resolve(root, 'src/module')]] as const;
    const { exports } = SelfPaths.published(manifest);
    if (!isRecord(exports) || Array.isArray(exports)) {
      return Object.fromEntries([own]);
    }
    const subpaths = Object.entries(exports).flatMap(([subpath, target]) => {
      const file = SelfPaths.exportTarget(target);
      const resolved = file === undefined ? '' : path.resolve(root, file);
      if (
        !subpath.startsWith('./') ||
        !file ||
        !ModuleCode.isInside(outDir, resolved)
      ) {
        return [];
      }
      const output = path
        .relative(outDir, resolved)
        .replace(OUTPUT_EXTENSION_PATTERN, '');
      const entry = Object.hasOwn(entries, output)
        ? entries[output]
        : undefined;
      const input =
        entry === undefined
          ? path.join('src', output)
          : entry.replace(SOURCE_EXTENSION_PATTERN, '');
      return [
        [`${name}/${subpath.slice(2)}`, [path.resolve(root, input)]] as const,
      ];
    });
    return Object.fromEntries([own, ...subpaths]);
  }

  /**
   * The `paths` that resolve the package's name to `types.d.mts` in `dir`, and the subpaths of its
   * other bundled entries to their declarations there, with the sources of those subpaths.
   * Subpaths into a runtime directory, or with a wildcard, are left out.
   *
   * @param root - The module root.
   * @param dir - Where the declarations of module code are written.
   * @param name - The package's name.
   * @param selfPaths - The paths {@link of} returns.
   * @param runtimeDirectories - The runtime directories, absolute.
   * @returns The paths and the sources.
   */
  public static async declarations(
    root: string,
    dir: string,
    name: string,
    selfPaths: PathMap,
    runtimeDirectories: readonly string[],
  ): Promise<OwnPaths> {
    const found = await Promise.all(
      Object.entries(selfPaths).map(async ([alias, targets]) => {
        const [target] = targets;
        const file =
          target && !alias.includes('*') && alias !== name
            ? await ModuleCode.probe(target)
            : undefined;
        return file &&
          SCRIPT_PATTERN.test(file) &&
          !runtimeDirectories.some((runtimeDirectory) =>
            ModuleCode.isInside(runtimeDirectory, file),
          )
          ? [{ alias, file }]
          : [];
      }),
    );
    const subpaths = found.flat();
    return {
      paths: Object.fromEntries([
        [name, [path.join(dir, 'types.d.mts')]] as const,
        ...subpaths.map(
          ({ alias, file }) =>
            [alias, [SelfPaths.declarationFile(root, dir, file)]] as const,
        ),
      ]),
      sources: subpaths.map(({ file }) => file),
    };
  }

  /**
   * Where the declaration of `file` is written in `dir`: at its path relative to the module root.
   *
   * @param root - The module root.
   * @param dir - The declarations directory.
   * @param file - The source.
   * @returns The declaration file.
   */
  public static declarationFile(
    root: string,
    dir: string,
    file: string,
  ): string {
    return path
      .join(dir, path.relative(root, file))
      .replace(SCRIPT_FORMAT_PATTERN, (_, format: string) => `.d.${format}ts`);
  }

  /**
   * `manifest` as pnpm publishes it, with the paths in `publishConfig` replacing their top-level
   * fields.
   *
   * @param manifest - The parsed `package.json`.
   * @returns The published manifest.
   */
  private static published(manifest: Readonly<Record<string, unknown>>) {
    const { publishConfig } = manifest;
    if (!isRecord(publishConfig)) {
      return manifest;
    }
    return {
      ...manifest,
      ...Object.fromEntries(
        PUBLISH_CONFIG_FIELDS.flatMap((field) =>
          publishConfig[field] === undefined
            ? []
            : [[field, publishConfig[field]] as const],
        ),
      ),
    };
  }

  /**
   * The file an `exports` target loads on `import`.
   *
   * @param target - The target.
   * @returns The file, when there is one.
   */
  private static exportTarget(target: unknown): string | undefined {
    if (typeof target === 'string') {
      return target;
    }
    if (isRecord(target) && !Array.isArray(target)) {
      return SelfPaths.exportTarget(
        target.import ?? target.default ?? target.types,
      );
    }
    return undefined;
  }
}
