import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { isRecord } from './is-record.js';
import { ModuleCode } from './module-code.js';
import type { PathMap } from './self-paths.js';

/** A triple-slash reference to a path. */
const REFERENCE_PATH_PATTERN = /^\/\/\/ <reference path="([^"]+)" \/>$/u;

/**
 * The files `nuxt-module-build prepare` (`@nuxt/module-builder` 2) rewrites in `.nuxt` once
 * `nuxi prepare` wrote it.
 */
export class PreparedTypes {
  /**
   * Writes to `file`, next to the app's `nuxt.d.ts` in `buildDir` so that its relative references
   * resolve the same, a copy of it for the module code project without Nitro's
   * `types/nitro-imports.d.ts`. That file only re-exports the server's auto-imports for `#imports`
   * in the server part, and refers to the module's server sources.
   *
   * @param buildDir - The `.nuxt` directory.
   * @param file - Where the copy is written (`.nuxt/nuxt.module.d.ts`).
   * @returns Nothing once written.
   */
  public static async writeNodeAppDeclarations(
    buildDir: string,
    file: string,
  ): Promise<void> {
    const serverImports = path.join(buildDir, 'types/nitro-imports.d.ts');
    const referenced = (from: string, line: string): string | undefined => {
      const target = REFERENCE_PATH_PATTERN.exec(line)?.[1];
      return target === undefined
        ? undefined
        : path.resolve(path.dirname(from), target);
    };
    const reference = (target: string): string =>
      `/// <reference path="${path.relative(path.dirname(file), target).split(path.sep).join('/')}" />`;
    const appEntry = path.join(buildDir, 'nuxt.d.ts');
    const appDeclarations = await readFile(appEntry, 'utf8');
    const lines = await Promise.all(
      appDeclarations.split('\n').map(async (line) => {
        const target = referenced(appEntry, line);
        if (!target) {
          return [line];
        }
        const nestedText =
          target && ModuleCode.isInside(buildDir, target)
            ? await readFile(target, 'utf8').catch(() => '')
            : '';
        const nested = nestedText
          .split('\n')
          .filter((nestedLine) => nestedLine.startsWith('/// <reference '));
        if (
          nested.some(
            (nestedLine) => referenced(target, nestedLine) === serverImports,
          )
        ) {
          return nested.flatMap((nestedLine) => {
            const nestedTarget = referenced(target, nestedLine);
            if (nestedTarget === serverImports) {
              return [];
            }
            return [nestedTarget ? reference(nestedTarget) : nestedLine];
          });
        }
        return target === serverImports ? [] : [reference(target)];
      }),
    );
    await writeFile(file, lines.flat().join('\n'));
  }

  /**
   * Rewrites `.nuxt/tsconfig.json`, one program over the module root, without the app's mapping
   * of the module's own package to declarations of module code, as that program has its sources,
   * and without the paths Nuxt derives from the directory of the module's entry, which exclude its
   * server runtime.
   *
   * @param file - `.nuxt/tsconfig.json`.
   * @param root - The module root.
   * @param own - What the app maps: its paths, the declarations' `types.d.mts`, the module's
   *   entry and the ambient declaration files.
   * @param own.ownPaths - The paths mapping the module's package.
   * @param own.ownTypes - The `types.d.mts` of the declarations of module code.
   * @param own.entryPath - The module's source entry.
   * @param own.ambient - The ambient declaration files.
   * @returns Nothing once written.
   */
  public static async writeCompatibilityTsconfig(
    file: string,
    root: string,
    own: {
      readonly ownPaths: PathMap;
      readonly ownTypes: string;
      readonly entryPath: string;
      readonly ambient: readonly string[];
    },
  ): Promise<void> {
    const parsed: unknown = JSON.parse(await readFile(file, 'utf8'));
    const config: Record<string, unknown> = isRecord(parsed) ? parsed : {};
    const dir = path.dirname(file);
    const strings = (value: unknown): string[] | undefined =>
      Array.isArray(value)
        ? value.filter((entry): entry is string => typeof entry === 'string')
        : undefined;
    const entryDir = path.dirname(own.entryPath);
    const isDerived = (pattern: string): boolean => {
      const resolved = path.resolve(dir, pattern);
      const inEntryDistribution =
        entryDir !== root &&
        ModuleCode.isInside(path.join(entryDir, 'dist'), resolved);
      return (
        resolved === own.ownTypes ||
        resolved === path.join(entryDir, 'runtime/server') ||
        inEntryDistribution
      );
    };
    const aliases = new Set(Object.keys(own.ownPaths));
    const rewritten = Object.entries(config).flatMap(
      ([key, value]): (readonly [string, unknown])[] => {
        if (key === 'files') {
          const files = strings(value)?.filter(
            (entry) => !own.ambient.includes(path.resolve(dir, entry)),
          );
          return files === undefined || files.length === 0
            ? []
            : [[key, files]];
        }
        const patterns =
          key === 'include' || key === 'exclude' ? strings(value) : undefined;
        if (patterns !== undefined) {
          return [[key, patterns.filter((pattern) => !isDerived(pattern))]];
        }
        if (key === 'compilerOptions' && isRecord(value)) {
          const { paths } = value;
          const options = isRecord(paths)
            ? {
                ...value,
                paths: Object.fromEntries(
                  Object.entries(paths).filter(
                    ([alias]) => !aliases.has(alias),
                  ),
                ),
              }
            : value;
          return [[key, PreparedTypes.withTsExtensions(options)]];
        }
        return [[key, value]];
      },
    );
    await writeFile(
      file,
      JSON.stringify(Object.fromEntries(rewritten), null, 2),
    );
  }

  /**
   * `options` with `allowImportingTsExtensions`, which module code needs for its `.ts` imports,
   * unless they set it or emit JavaScript.
   *
   * @param options - Compiler options.
   * @returns The options.
   */
  private static withTsExtensions(
    options: Readonly<Record<string, unknown>>,
  ): Readonly<Record<string, unknown>> {
    return options.allowImportingTsExtensions === undefined &&
      (Boolean(options.noEmit) || Boolean(options.emitDeclarationOnly))
      ? { ...options, allowImportingTsExtensions: true }
      : options;
  }
}
