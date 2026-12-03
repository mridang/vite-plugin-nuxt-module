import { stat } from 'node:fs/promises';
import path from 'node:path';

import { NUXT_BUILD_DIR, PROJECT_TSCONFIG } from './defaults.js';
import { exists } from './exists.js';
import { isRecord } from './is-record.js';
import { PackageResolver } from './resolve.js';
import { Tsconfig } from './tsconfig.js';
import type { TS } from './tsconfig.js';

/** The parts of a tsconfig file the chain check reads. */
interface TsconfigJson {
  readonly references?: readonly { readonly path: string }[];
  readonly extends?: unknown;
}

/**
 * Whether a parsed tsconfig has the `references` this check reads: a list of objects with a `path`.
 *
 * @param value - The parsed file.
 * @returns Whether it has that shape.
 */
function isTsconfigJson(value: unknown): value is TsconfigJson {
  return (
    isRecord(value) &&
    (value.references === undefined ||
      (Array.isArray(value.references) &&
        value.references.every(
          (reference: unknown) =>
            isRecord(reference) && typeof reference.path === 'string',
        )))
  );
}

/**
 * Whether `file` is a file.
 *
 * @param file - A path.
 * @returns Whether it exists and is a file.
 */
async function isFile(file: string): Promise<boolean> {
  return stat(file)
    .then((info) => info.isFile())
    .catch(() => false);
}

/**
 * The tsconfig a module is typed and transpiled with, and the chain of files it extends. A Nuxt
 * module's tsconfig usually extends `.nuxt/tsconfig.json` (Nuxt's aliases, `#app`, the hoisted
 * `@nuxt/schema`), which only `nuxi prepare` writes: a build without it would type the module with
 * other options than the editor does, so a broken chain fails with what to run instead.
 */
export class TsconfigChain {
  /**
   * @param root - The package's directory.
   * @param name - The tsconfig the options name, relative to `root`.
   */
  public constructor(
    private readonly root: string,
    private readonly name: string | undefined,
  ) {}

  /**
   * The first file `file` extends or references by path (recursively) that does not exist.
   *
   * @param ts - The compiler that reads the files.
   * @param file - The tsconfig at the start of the chain.
   * @returns The missing file, or `undefined` when the chain is complete.
   * @throws {Error} When a file in the chain cannot be read.
   */
  public static async missing(
    ts: TS,
    file: string,
  ): Promise<string | undefined> {
    const unresolved = await TsconfigChain.unresolved(ts, file);
    return unresolved.at(0);
  }

  /**
   * Every file `file` extends or references by path (recursively) that does not exist, in the
   * order the chain names them. Each file is read as TypeScript reads it (comments, trailing
   * commas, a byte-order mark), without applying its chain; package `extends` (`"@nuxt/tsconfig"`)
   * are left to TypeScript.
   *
   * @param ts - The compiler that reads the files.
   * @param file - The tsconfig at the start of the chain.
   * @returns The missing files, none when the chain is complete.
   * @throws {Error} When a file in the chain cannot be read.
   */
  public static async unresolved(ts: TS, file: string): Promise<string[]> {
    if (!(await isFile(file))) {
      return [file];
    }
    const read = ts.readConfigFile(file, ts.sys.readFile.bind(ts.sys));
    if (read.error) {
      throw new Error(
        `cannot read ${file}: ${ts.flattenDiagnosticMessageText(read.error.messageText, '\n')}`,
      );
    }
    const config: unknown = read.config ?? {};
    if (!isTsconfigJson(config)) {
      throw new TypeError(
        `cannot read ${file}: its references are not a list of paths`,
      );
    }
    const references = await Promise.all(
      (config.references ?? []).map(async (reference) => {
        const target = path.resolve(path.dirname(file), reference.path);
        const found = await Promise.all([
          isFile(target),
          isFile(`${target}.json`),
          isFile(path.join(target, PROJECT_TSCONFIG)),
        ]);
        return found.some(Boolean) ? undefined : target;
      }),
    );
    const extended: unknown[] = Array.isArray(config.extends)
      ? config.extends
      : [config.extends];
    const chained = await Promise.all(
      extended.map(async (entry): Promise<string[]> => {
        if (
          typeof entry !== 'string' ||
          !(entry.startsWith('.') || path.isAbsolute(entry))
        ) {
          return [];
        }
        const target = path.resolve(path.dirname(file), entry);
        const next =
          (await isFile(target)) || target.endsWith('.json')
            ? target
            : `${target}.json`;
        return TsconfigChain.unresolved(ts, next);
      }),
    );
    return [
      ...references.filter((target) => target !== undefined),
      ...chained.flat(),
    ];
  }

  /**
   * The tsconfig, its chain checked.
   *
   * @returns Its absolute path.
   * @throws {Error} When there is none, or its chain names a file that does not exist.
   */
  public async effective(): Promise<string> {
    const base = await Tsconfig.locate(this.root, this.name);
    if (!base) {
      throw new Error(
        `nuxtModule: no tsconfig found in ${this.root} or above it`,
      );
    }
    const ts = await new PackageResolver(this.root).anyTypeScript();
    const missing = await TsconfigChain.missing(ts, base);
    if (missing) {
      throw new Error(this.brokenMessage(base, missing));
    }
    return base;
  }

  /**
   * The directories, other than the package's own, that hold a `.nuxt` the chain extends which is
   * not written yet, and which exist. `nuxi prepare` writes only its own root's `.nuxt`, so each of
   * these is prepared as well (a playground the module's tsconfig extends, for one).
   *
   * @returns Their absolute paths, each once.
   * @throws {Error} When the chain cannot be read.
   */
  public async pendingNuxtRoots(): Promise<string[]> {
    const base = await Tsconfig.locate(this.root, this.name);
    if (!base) {
      return [];
    }
    const ts = await new PackageResolver(this.root).anyTypeScript();
    const own = path.resolve(this.root);
    const unresolved = await TsconfigChain.unresolved(ts, base);
    const directories = [
      ...new Set(
        unresolved
          .filter(
            (file) => path.basename(path.dirname(file)) === NUXT_BUILD_DIR,
          )
          .map((file) => path.dirname(path.dirname(file)))
          .filter((directory) => directory !== own),
      ),
    ];
    const present = await Promise.all(
      directories.map(async (directory) => exists(directory)),
    );
    return directories.filter((_, index) => present[index]);
  }

  /**
   * {@link effective}, or `undefined` when the module has no tsconfig at all and needs none (no
   * declarations): the transpiler then finds the nearest one itself.
   *
   * @param required - Whether the build needs a tsconfig.
   * @returns Its absolute path, when there is one.
   * @throws {Error} When one is needed and its chain is broken.
   */
  public async optional(required: boolean): Promise<string | undefined> {
    const base = await Tsconfig.locate(this.root, this.name);
    if (!required && (!base || !(await exists(base)))) {
      return undefined;
    }
    return this.effective();
  }

  /**
   * Why the module cannot be typed with `tsconfig`, whose chain names `missing`, and what fixes it.
   *
   * @param tsconfig - The tsconfig.
   * @param missing - The file it needs.
   * @returns The message.
   */
  private brokenMessage(tsconfig: string, missing: string): string {
    const generated = missing.split(path.sep).includes(NUXT_BUILD_DIR);
    return [
      `nuxtModule: ${path.relative(this.root, tsconfig) || tsconfig} needs ${path.relative(this.root, missing) || missing}, which does not exist.`,
      generated
        ? 'It is written by `nuxi prepare`: run that before the build, or set `prepare: true` to have the build run it.'
        : 'Create it, or point `tsconfig` at a tsconfig whose chain is complete.',
    ].join(' ');
  }
}
