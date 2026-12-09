import path from 'node:path';

import { isRecord } from './is-record.js';
import { NUXT_BUILD_DIR_PATTERN } from './module-code.js';
import type { TS } from './tsconfig.js';

/** Compiler options that hold one path. */
const PATH_OPTIONS: ReadonlySet<string> = new Set([
  'baseUrl',
  'rootDir',
  'outDir',
  'declarationDir',
  'tsBuildInfoFile',
]);
/** Compiler options that hold a list of paths. */
const PATH_LIST_OPTIONS: ReadonlySet<string> = new Set([
  'rootDirs',
  'typeRoots',
]);
/** The placeholder TypeScript replaces with the directory of the tsconfig being compiled. */
// eslint-disable-next-line no-template-curly-in-string -- TypeScript's own `${configDir}` placeholder, not a template
const CONFIG_DIR = '${configDir}';
/** A relative path. */
const RELATIVE_PATH_PATTERN = /^\.\.?[\\/]/u;

/** The options a tsconfig and the tsconfigs it extends set, merged. */
interface Inherited {
  readonly compilerOptions: Record<string, unknown>;
  readonly exclude?: readonly string[];
}

/** One tsconfig of the chain, with the directory its `paths` resolve against. */
interface Layer extends Inherited {
  readonly pathsBase?: string;
}

/**
 * The module root's own `tsconfig.json` as `@nuxt/module-builder` 2 reads it: the
 * `compilerOptions` and `exclude` it and the tsconfigs it extends set, apart from those in a
 * `.nuxt`, and whether it has project `references` (the tsconfig layout of module-builder 2).
 */
export class RootTsconfig {
  /**
   * @param compilerOptions - The merged compiler options, with paths made absolute.
   * @param exclude - The merged `exclude`, absolute.
   * @param references - Whether the tsconfig has `references`.
   */
  public constructor(
    public readonly compilerOptions: Readonly<Record<string, unknown>>,
    public readonly exclude: readonly string[] | undefined,
    public readonly references: boolean,
  ) {}

  /**
   * Reads `<dir>/tsconfig.json`.
   *
   * @param ts - The compiler.
   * @param dir - The module root.
   * @returns The tsconfig.
   */
  public static read(ts: TS, dir: string): RootTsconfig {
    const file = path.join(dir, 'tsconfig.json');
    const raw = RootTsconfig.raw(ts, file);
    const references = raw.references;
    const inherited = RootTsconfig.inherited(ts, file, (target) =>
      NUXT_BUILD_DIR_PATTERN.test(target),
    );
    return new RootTsconfig(
      inherited.compilerOptions,
      inherited.exclude,
      Array.isArray(references) && references.length > 0,
    );
  }

  /**
   * Whether `<dir>/tsconfig.json` has project `references`, the layout `@nuxt/module-builder` 2
   * documents: a tsconfig with `"files": []` that references the parts `nuxi prepare` writes in
   * `.nuxt`.
   *
   * @param ts - The compiler.
   * @param dir - The module root.
   * @returns Whether it has references.
   */
  public static hasReferences(ts: TS, dir: string): boolean {
    const { references } = RootTsconfig.raw(
      ts,
      path.join(dir, 'tsconfig.json'),
    );
    return Array.isArray(references) && references.length > 0;
  }

  /**
   * The JSON of a tsconfig, comments allowed.
   *
   * @param ts - The compiler.
   * @param file - The tsconfig.
   * @returns Its object, empty when it cannot be read.
   */
  private static raw(ts: TS, file: string): Record<string, unknown> {
    const config: unknown = ts.readConfigFile(file, (name) =>
      ts.sys.readFile(name),
    ).config;
    return isRecord(config) ? config : {};
  }

  /**
   * The `compilerOptions` and `exclude` of `file` and of the tsconfigs it extends, apart from
   * those `skip` matches, merged as TypeScript merges them, with paths made absolute. `paths`
   * resolve against the merged `baseUrl`, or else the directory of the tsconfig that sets them.
   *
   * @param ts - The compiler.
   * @param file - The tsconfig.
   * @param skip - Which extended tsconfigs to leave out.
   * @returns The merged options.
   */
  private static inherited(
    ts: TS,
    file: string,
    skip: (target: string) => boolean,
  ): Inherited {
    const configDir = path.dirname(file);
    const layer = (current: string, ancestors: readonly string[]): Layer => {
      const raw = RootTsconfig.raw(ts, current);
      const extended: unknown[] = [raw.extends ?? []].flat();
      const bases = extended.flatMap((target) => {
        const resolved =
          typeof target === 'string'
            ? RootTsconfig.resolveExtends(ts, target, path.dirname(current))
            : undefined;
        return resolved === undefined ||
          ancestors.includes(resolved) ||
          skip(resolved)
          ? []
          : [layer(resolved, [...ancestors, current])];
      });
      const own = isRecord(raw.compilerOptions) ? raw.compilerOptions : {};
      const exclude = Array.isArray(raw.exclude)
        ? raw.exclude.flatMap((pattern: unknown) =>
            typeof pattern === 'string'
              ? [
                  path.resolve(
                    path.dirname(current),
                    pattern.replace(CONFIG_DIR, configDir),
                  ),
                ]
              : [],
          )
        : bases.findLast((base) => base.exclude)?.exclude;
      return {
        compilerOptions: {
          ...bases.reduce<Record<string, unknown>>(
            (merged, base) => ({ ...merged, ...base.compilerOptions }),
            {},
          ),
          ...RootTsconfig.absoluteOptions(
            own,
            path.dirname(current),
            configDir,
          ),
        },
        exclude,
        pathsBase: isRecord(own.paths)
          ? path.dirname(current)
          : bases.findLast((base) => base.pathsBase)?.pathsBase,
      };
    };
    const { pathsBase, compilerOptions, exclude } = layer(file, []);
    const { paths, baseUrl } = compilerOptions;
    const base = typeof baseUrl === 'string' ? baseUrl : pathsBase;
    if (!isRecord(paths) || base === undefined) {
      return { compilerOptions, exclude };
    }
    return {
      compilerOptions: {
        ...compilerOptions,
        paths: Object.fromEntries(
          Object.entries(paths).map(([alias, targets]) => [
            alias,
            Array.isArray(targets)
              ? targets.map((target) => path.resolve(base, String(target)))
              : targets,
          ]),
        ),
      },
      exclude,
    };
  }

  /**
   * The existing tsconfig that an `extends` entry of a tsconfig in `from` names, resolved by
   * TypeScript.
   *
   * @param ts - The compiler.
   * @param target - The `extends` entry.
   * @param from - The directory of the tsconfig.
   * @returns The tsconfig it names, when it exists.
   */
  private static resolveExtends(
    ts: TS,
    target: string,
    from: string,
  ): string | undefined {
    const file = path.join(from, 'tsconfig.json');
    const source = ts.readJsonConfigFile(file, () =>
      JSON.stringify({ extends: target, files: [], include: [] }),
    );
    ts.parseJsonSourceFileConfigFileContent(
      source,
      { ...ts.sys, readDirectory: () => [] },
      from,
      undefined,
      file,
    );
    // TypeScript records the tsconfigs a config extends on its source file, without a public type.
    const extended: unknown =
      'extendedSourceFiles' in source ? source.extendedSourceFiles : undefined;
    const first: unknown = Array.isArray(extended) ? extended[0] : undefined;
    return typeof first === 'string' ? first : undefined;
  }

  /**
   * Path options resolved against `from`, the layer's directory. `${configDir}` and relative
   * `types` are the leaf tsconfig's. `paths` are resolved once merged.
   *
   * @param options - The layer's own compiler options.
   * @param from - The layer's directory.
   * @param configDir - The leaf tsconfig's directory.
   * @returns The options.
   */
  private static absoluteOptions(
    options: Readonly<Record<string, unknown>>,
    from: string,
    configDir: string,
  ) {
    const dir = (value: string): string =>
      path.resolve(from, value.replace(CONFIG_DIR, configDir));
    // eslint-disable-next-line tslop/no-unknown-returns -- compiler option values are arbitrary JSON, and only path options are rewritten
    const absolute = (key: string, value: unknown): unknown => {
      if (PATH_OPTIONS.has(key) && typeof value === 'string') {
        return dir(value);
      }
      if (PATH_LIST_OPTIONS.has(key) && Array.isArray(value)) {
        return value.map((entry) => dir(String(entry)));
      }
      if (key === 'types' && Array.isArray(value)) {
        return value.map((type: unknown) =>
          typeof type === 'string' &&
          (RELATIVE_PATH_PATTERN.test(type) || type.includes(CONFIG_DIR))
            ? path.resolve(configDir, type.replace(CONFIG_DIR, configDir))
            : type,
        );
      }
      if (key === 'paths' && isRecord(value)) {
        return Object.fromEntries(
          Object.entries(value).map(([alias, targets]) => [
            alias,
            Array.isArray(targets)
              ? targets.map((target) =>
                  String(target).replace(CONFIG_DIR, configDir),
                )
              : targets,
          ]),
        );
      }
      return value;
    };
    return Object.fromEntries(
      Object.entries(options).map(([key, value]) => [
        key,
        absolute(key, value),
      ]),
    );
  }
}
