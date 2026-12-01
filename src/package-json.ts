import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { isRecord } from './is-record.js';

/** The manifest fields that name a file consumers load: entry points and type entry points. */
const PUBLISHED_FIELDS = [
  'exports',
  'main',
  'module',
  'types',
  'typings',
  'typesVersions',
] as const;

/** A dependency list: package names mapped to version ranges. */
type DependencyMap = Readonly<Record<string, string>>;

/**
 * A package's `package.json`, read with the fields this package uses typed: each keeps its value
 * only when it has the type the field is declared with.
 */
export class PackageManifest {
  /**
   * @param fields - Every field of the manifest, as JSON parsed it.
   */
  private constructor(
    private readonly fields: Readonly<Record<string, unknown>>,
  ) {}

  /**
   * Parses the text of a `package.json`.
   *
   * @param text - The JSON text of the manifest.
   * @returns The manifest.
   * @throws {TypeError} When the text is not a JSON object.
   */
  public static parse(text: string): PackageManifest {
    const json: unknown = JSON.parse(text);
    if (!isRecord(json)) {
      throw new TypeError('a package.json must hold a JSON object');
    }
    return new PackageManifest(json);
  }

  /**
   * Reads the `package.json` of the package at `root`.
   *
   * @param root - The package's directory.
   * @returns The manifest.
   * @throws {Error} When it cannot be read or parsed.
   */
  public static async read(root: string): Promise<PackageManifest> {
    return PackageManifest.parse(
      await readFile(path.resolve(root, 'package.json'), 'utf8'),
    );
  }

  /**
   * The package name.
   *
   * @returns The name, when the manifest has one.
   */
  public get name(): string | undefined {
    return PackageManifest.text(this.fields.name);
  }

  /**
   * The package version.
   *
   * @returns The version, when the manifest has one.
   */
  public get version(): string | undefined {
    return PackageManifest.text(this.fields.version);
  }

  /**
   * The `exports` field, as written.
   *
   * @returns Its value.
   */
  // eslint-disable-next-line tslop/no-unknown-returns -- the exports field is arbitrary JSON by specification, and ExportsMap reads it
  public get exports(): unknown {
    return this.fields.exports;
  }

  /**
   * Whether the package is an ES module package (`"type": "module"`).
   *
   * @returns Whether it is.
   */
  public get isModule(): boolean {
    return this.fields.type === 'module';
  }

  /**
   * The names the package depends on at runtime: its dependencies, peer dependencies and optional
   * dependencies, in that order (never its development dependencies).
   *
   * @returns The dependency names.
   */
  public declaredDependencies(): readonly string[] {
    return [
      ...Object.keys(
        PackageManifest.dependencyMap(this.fields.dependencies) ?? {},
      ),
      ...Object.keys(
        PackageManifest.dependencyMap(this.fields.peerDependencies) ?? {},
      ),
      ...Object.keys(
        PackageManifest.dependencyMap(this.fields.optionalDependencies) ?? {},
      ),
    ];
  }

  /**
   * Whether the manifest names `file` as something consumers load: an `exports` target, `main`,
   * `module`, `types`, `typings` or a `typesVersions` target. A file it names nowhere is
   * unreachable once published.
   *
   * @param root - The package's directory, which the manifest's paths are relative to.
   * @param file - The absolute file.
   * @returns Whether a consumer can reach it.
   */
  public names(root: string, file: string): boolean {
    return PUBLISHED_FIELDS.flatMap((field) =>
      PackageManifest.strings(this.fields[field]),
    ).some((target) => path.resolve(root, target) === path.resolve(file));
  }

  /**
   * The value of a field that must be a string.
   *
   * @param value - The field's value.
   * @returns The string, or `undefined` when it is anything else.
   */
  private static text(value: unknown): string | undefined {
    return typeof value === 'string' ? value : undefined;
  }

  /**
   * The value of a field that must map names to strings (the dependency lists).
   *
   * @param value - The field's value.
   * @returns The map, or `undefined` when it is not one.
   */
  private static dependencyMap(value: unknown): DependencyMap | undefined {
    if (!isRecord(value)) {
      return undefined;
    }
    const entries = Object.entries(value).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    );
    return entries.length === Object.keys(value).length
      ? Object.fromEntries(entries)
      : undefined;
  }

  /**
   * Every string a JSON value holds, nested ones included.
   *
   * @param value - The JSON value.
   * @returns Its strings.
   */
  private static strings(value: unknown): readonly string[] {
    if (typeof value === 'string') {
      return [value];
    }
    if (Array.isArray(value)) {
      return value.flatMap((item) => PackageManifest.strings(item));
    }
    if (isRecord(value)) {
      return Object.values(value).flatMap((item) =>
        PackageManifest.strings(item),
      );
    }
    return [];
  }
}
