import path from 'node:path';

import { isRecord } from './is-record.js';

const PACKAGE_SPECIFIER_PATTERN = /^((?:@[^/]+\/)?[^/]+)(\/.*)?$/u;

/** The export conditions a tool is loaded through: how Node's ESM loader resolves it. */
const IMPORT_CONDITIONS: readonly string[] = ['import', 'node', 'default'];

/** The export conditions a CommonJS consumer resolves through. */
export const REQUIRE_CONDITIONS: readonly string[] = [
  'require',
  'node',
  'default',
];

/** A specifier's package name and the subpath (`.`, `./sub`) inside it. */
export interface PackageSpecifier {
  readonly name: string;
  readonly subpath: string;
}

/**
 * A package's `exports` field, read the way Node resolves it: condition sugar (`{ import: … }` for
 * `.`), subpath maps, nested conditions, fallback arrays and `*` patterns (longest prefix first).
 */
export class ExportsMap {
  /**
   * @param field - The `exports` field, as written.
   */
  public constructor(private readonly field: unknown) {}

  /**
   * Splits a bare specifier into its package name and subpath (`@scope/pkg/sub` → `@scope/pkg`, `./sub`).
   *
   * @param specifier - The bare specifier.
   * @returns Its package name and subpath.
   */
  public static specifier(specifier: string): PackageSpecifier {
    const [, name = specifier, sub = ''] =
      PACKAGE_SPECIFIER_PATTERN.exec(specifier) ?? [];
    return { name, subpath: `.${sub}` };
  }

  /**
   * The file `subpath` names under `conditions`.
   *
   * @param subpath - `.` or `./sub`.
   * @param conditions - The conditions matched, in the order the map lists them.
   * @returns The target, relative to the package, or `undefined` when it exports none.
   */
  public target(
    subpath: string,
    conditions: readonly string[] = IMPORT_CONDITIONS,
  ): string | undefined {
    const map = this.subpaths();
    if (subpath in map) {
      return ExportsMap.resolve(map[subpath], conditions);
    }
    const found = Object.keys(map)
      .filter((key) => key.includes('*'))
      .toSorted((a, b) => b.indexOf('*') - a.indexOf('*'))
      .map((key) => ({ key, parts: key.split('*') }))
      .find(
        ({ parts: [prefix = '', suffix = ''] }) =>
          subpath.startsWith(prefix) &&
          subpath.endsWith(suffix) &&
          subpath.length >= prefix.length + suffix.length,
      );
    if (!found) {
      return undefined;
    }
    const [prefix = '', suffix = ''] = found.parts;
    const match = subpath.slice(prefix.length, subpath.length - suffix.length);
    return ExportsMap.resolve(map[found.key], conditions)?.replaceAll(
      '*',
      match,
    );
  }

  /**
   * The files an explicit `require` condition names, one per subpath that is not a pattern, relative
   * to the package (`dist/index.cjs`). A plain string target is not one: it serves every condition.
   *
   * @returns The files, in the order the map lists them.
   */
  public requireFiles(): readonly string[] {
    return Object.entries(this.subpaths())
      .filter(([subpath, value]) => !subpath.includes('*') && isRecord(value))
      .map(([, value]) => ExportsMap.resolve(value, ['require']))
      .filter((target): target is string => target !== undefined)
      .map((target) => path.posix.normalize(target));
  }

  /**
   * The field as a map of subpaths: a field whose keys are no subpaths is the `.` entry's.
   *
   * @returns The subpath map.
   */
  private subpaths(): Readonly<Record<string, unknown>> {
    return isRecord(this.field) &&
      !Array.isArray(this.field) &&
      Object.keys(this.field).some((key) => key.startsWith('.'))
      ? this.field
      : { '.': this.field };
  }

  /**
   * The target of one exports value: a string, the first matching condition in the order the map
   * lists them (nested conditions followed), or the first array item that resolves.
   *
   * @param value - The value.
   * @param conditions - The conditions matched.
   * @returns The target, or `undefined` when none matches.
   */
  private static resolve(
    value: unknown,
    conditions: readonly string[],
  ): string | undefined {
    if (typeof value === 'string') {
      return value;
    }
    if (Array.isArray(value)) {
      return value
        .values()
        .map((item) => ExportsMap.resolve(item, conditions))
        .find((target) => target !== undefined);
    }
    if (!isRecord(value)) {
      return undefined;
    }
    return Object.entries(value)
      .values()
      .filter(([condition]) => conditions.includes(condition))
      .map(([, nested]) => ExportsMap.resolve(nested, conditions))
      .find((target) => target !== undefined);
  }
}
