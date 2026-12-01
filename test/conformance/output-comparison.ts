import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import { compareText } from './compare-text.js';
import { FileEquivalence } from './file-equivalence.js';

/** How the two builds' output directories compare. */
export interface OutputDifferences {
  /** Files only `@nuxt/module-builder` wrote. */
  readonly onlyBaseline: readonly string[];
  /** Files only the plugin wrote. */
  readonly onlyPlugin: readonly string[];
  /** Whether `module.json` is the same, apart from the `builder` that wrote it. */
  readonly moduleJson: boolean;
  /** The runtime files both wrote that differ in more than formatting. */
  readonly runtimeDifferent: readonly string[];
  /** The runtime files both wrote that differ only in formatting. */
  readonly runtimeEquivalent: readonly string[];
}

/**
 * A shared chunk's content hash in its file name (`shared/icon.D__jzBct.d.mts`): each bundler
 * hashes its own output, so the two builds never agree on it.
 */
const CHUNK_HASH_PATTERN =
  /^(shared\/[^/]+)\.[\w-]{8}((?:\.d)?\.[cm]?[jt]s(?:\.map)?)$/u;

/** The fields of a `module.json`, as JSON reads them. */
type ModuleJson = Readonly<Record<string, unknown>>;

/** The file-level comparison of the two snapshots of a module's output directory. */
export class OutputComparison {
  /**
   * @param baseline - The `@nuxt/module-builder` snapshot.
   * @param plugin - The plugin's snapshot.
   */
  public constructor(
    private readonly baseline: string,
    private readonly plugin: string,
  ) {}

  /**
   * Compares the file lists, `module.json` and every runtime file.
   *
   * @returns The differences found.
   */
  public async differences(): Promise<OutputDifferences> {
    const [baselineFiles, pluginFiles] = await Promise.all([
      OutputComparison.files(this.baseline),
      OutputComparison.files(this.plugin),
    ]);
    const inPlugin = new Set(pluginFiles);
    const inBaseline = new Set(baselineFiles);
    const shared = baselineFiles.filter(
      (file) => inPlugin.has(file) && file.startsWith('runtime/'),
    );
    const kinds = await Promise.all(
      shared.map(async (file) => {
        const [a, b] = await Promise.all([
          readFile(path.join(this.baseline, file)),
          readFile(path.join(this.plugin, file)),
        ]);
        return { file, kind: new FileEquivalence(file).compare(a, b) };
      }),
    );
    const [baselineMeta, pluginMeta] = await Promise.all([
      OutputComparison.moduleJson(this.baseline),
      OutputComparison.moduleJson(this.plugin),
    ]);
    return {
      onlyBaseline: baselineFiles.filter((file) => !inPlugin.has(file)),
      onlyPlugin: pluginFiles.filter((file) => !inBaseline.has(file)),
      moduleJson:
        baselineMeta !== undefined &&
        isDeepStrictEqual(baselineMeta, pluginMeta),
      runtimeDifferent: kinds
        .filter((entry) => entry.kind === 'different')
        .map((entry) => entry.file),
      runtimeEquivalent: kinds
        .filter((entry) => entry.kind === 'equivalent')
        .map((entry) => entry.file),
    };
  }

  /**
   * A snapshot's `module.json` without its `builder` field.
   *
   * @param directory - The snapshot.
   * @returns Its fields, or `undefined` when it has none.
   */
  private static async moduleJson(
    directory: string,
  ): Promise<ModuleJson | undefined> {
    const text = await readFile(
      path.join(directory, 'module.json'),
      'utf8',
    ).catch(() => undefined);
    if (text === undefined) {
      return undefined;
    }
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== 'object' || parsed === null) {
      return undefined;
    }
    return Object.fromEntries(
      Object.entries(parsed).filter(([key]) => key !== 'builder'),
    );
  }

  /**
   * Every file under `directory`, relative to it with forward slashes, a shared chunk's hash
   * replaced by `[hash]`, sorted.
   *
   * @param directory - A snapshot directory.
   * @returns Its files.
   */
  private static async files(directory: string): Promise<string[]> {
    const entries = await readdir(directory, {
      recursive: true,
      withFileTypes: true,
    });
    return entries
      .filter((entry) => entry.isFile())
      .map((entry) =>
        path
          .relative(directory, path.join(entry.parentPath, entry.name))
          .split(path.sep)
          .join('/')
          .replace(CHUNK_HASH_PATTERN, '$1.[hash]$2'),
      )
      .toSorted(compareText);
  }
}
