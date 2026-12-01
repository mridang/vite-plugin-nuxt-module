import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { version } from 'vite';

import { MODULE_JSON } from './defaults.js';
import { isRecord } from './is-record.js';
import { PackageManifest } from './package-json.js';

/** Fields of a JSON object. */
type Fields = Readonly<Record<string, unknown>>;

/** The package name and version `module.json` falls back to. */
interface PackageIdentity {
  readonly name?: string;
  readonly version?: string;
}

/** What `module.json` is written from. */
export interface ModuleJsonOptions {
  readonly root: string;
  readonly outDir: string;
  readonly extension: string;
  readonly moduleMeta?: Fields;
}

/**
 * The `module.json` of a built module: what its `getMeta()` returns, the package's name and
 * version where it gives none, the builder, then the extra fields the options give.
 */
export class ModuleJson {
  /**
   * @param options - Where the module is and what to add.
   */
  public constructor(private readonly options: ModuleJsonOptions) {}

  /**
   * The tools a module was built with, as `module.json` records them: this plugin and Vite.
   *
   * @returns Each tool's version, by name.
   * @throws {TypeError} When this package's manifest has no name or version.
   */
  public static async builder(): Promise<Record<string, string>> {
    const own = PackageManifest.parse(
      await readFile(
        fileURLToPath(new URL('../package.json', import.meta.url)),
        'utf8',
      ),
    );
    if (own.name === undefined || own.version === undefined) {
      throw new TypeError(
        'the package.json of this package has no name or version',
      );
    }
    return { [own.name]: own.version, vite: version };
  }

  /**
   * The fields of `module.json`.
   *
   * @param meta - What `getMeta()` returns.
   * @param identity - The package's name and version.
   * @param extra - Fields added last.
   * @returns The fields.
   */
  public static async compose(
    meta: Fields,
    identity: PackageIdentity,
    extra?: Fields,
  ): Promise<Record<string, unknown>> {
    return {
      ...meta,
      ...(meta.name ? {} : { name: identity.name }),
      ...(meta.version ? {} : { version: identity.version }),
      builder: await ModuleJson.builder(),
      ...extra,
    };
  }

  /**
   * Imports the built `module<extension>` and writes its `module.json` next to it.
   *
   * @returns Nothing once written.
   * @throws {Error} When the built module cannot be imported.
   */
  public async write(): Promise<void> {
    const o = this.options;
    const file = path.join(o.outDir, `module${o.extension}`);
    // eslint-disable-next-line no-unsanitized/method -- loads the module this build just wrote
    const loaded: unknown = await import(
      `${pathToFileURL(file).href}?t=${Date.now()}`
    );
    const json = await ModuleJson.compose(
      await ModuleJson.meta(loaded),
      await PackageManifest.read(o.root),
      o.moduleMeta,
    );
    await writeFile(
      path.join(o.outDir, MODULE_JSON),
      JSON.stringify(json, null, 2),
    );
  }

  /**
   * What a loaded module's default export's `getMeta()` returns.
   *
   * @param loaded - The module's namespace.
   * @returns Its meta, or nothing when it offers none.
   */
  private static async meta(loaded: unknown): Promise<Fields> {
    const exported = isRecord(loaded) ? loaded.default : undefined;
    if (typeof exported !== 'function' && !isRecord(exported)) {
      return {};
    }
    if (!('getMeta' in exported) || typeof exported.getMeta !== 'function') {
      return {};
    }
    const getMeta = exported.getMeta;
    const meta: unknown = await Reflect.apply(getMeta, exported, []);
    return isRecord(meta) ? meta : {};
  }
}
