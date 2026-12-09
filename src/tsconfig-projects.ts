import path from 'node:path';

import { exists, firstFound } from './exists.js';
import { isRecord } from './is-record.js';
import { NUXT_BUILD_DIR_PATTERN } from './module-code.js';
import type { PathMap } from './self-paths.js';
import type { TS } from './tsconfig.js';
import type TypeScript from 'typescript';

/** The tsconfig of an app, or of the app part Nuxt generates. */
const APP_TSCONFIG_PATTERN = /[\\/]tsconfig(?:\.app)?\.json$/u;

/** One tsconfig, parsed with the tsconfigs it extends. */
export interface Project {
  readonly path: string;
  readonly parsed: TypeScript.ParsedCommandLine;
}

/**
 * The tsconfigs of a module as `@nuxt/module-builder` 2 reads them: the nearest `tsconfig.json`
 * above the module root and the projects it references, transitively, with the module's own
 * tsconfigs before those Nuxt generates and, of those, the app's last, as its files include the
 * others'. Each source file is compiled with the first referenced project that includes it,
 * falling back to the root tsconfig.
 */
export class TsconfigProjects {
  /**
   * @param ts - The compiler.
   * @param root - The root tsconfig.
   * @param projects - The referenced projects, ordered.
   */
  private constructor(
    private readonly ts: TS,
    public readonly root: Project | undefined,
    public readonly projects: readonly Project[],
  ) {}

  /**
   * Reads the tsconfigs of the module in `dir`.
   *
   * @param ts - The compiler.
   * @param dir - The module root.
   * @returns Its tsconfigs.
   */
  public static async read(ts: TS, dir: string): Promise<TsconfigProjects> {
    const depth = path.resolve(dir).split(path.sep).length;
    const candidates = Array.from({ length: depth }, (_, up) =>
      path.resolve(
        dir,
        ...Array.from({ length: up }, () => '..'),
        'tsconfig.json',
      ),
    );
    const file = await firstFound(candidates, async (candidate) =>
      (await exists(candidate)) ? candidate : undefined,
    );
    const root = file ? TsconfigProjects.parse(ts, file, false) : undefined;
    return new TsconfigProjects(
      ts,
      root,
      root ? TsconfigProjects.allReferenced(ts, root, new Set()) : [],
    );
  }

  /**
   * Parses a tsconfig with the tsconfigs it extends.
   *
   * @param ts - The compiler.
   * @param file - The tsconfig.
   * @param vue - Whether single-file components count as its files.
   * @returns The project.
   */
  public static parse(ts: TS, file: string, vue: boolean): Project {
    const extraFileExtensions = vue
      ? [
          {
            extension: 'vue',
            isMixedContent: true,
            scriptKind: ts.ScriptKind.Deferred,
          },
        ]
      : undefined;
    const parsed = ts.getParsedCommandLineOfConfigFile(
      file,
      {},
      { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => undefined },
      undefined,
      undefined,
      extraFileExtensions,
    );
    return {
      path: file,
      parsed: parsed ?? {
        options: {},
        fileNames: [],
        errors: [],
      },
    };
  }

  /**
   * The `paths` of a project, made absolute.
   *
   * @param project - The project.
   * @returns The paths.
   */
  public static paths(project: Project): PathMap {
    // TypeScript records the directory relative `paths` resolve against as `pathsBasePath`.
    // eslint-disable-next-line @typescript-eslint/no-deprecated, sonarjs/deprecation -- TypeScript still resolves `paths` against `baseUrl` where a tsconfig sets it
    const { paths, baseUrl, pathsBasePath: pathsBase } = project.parsed.options;
    const base =
      baseUrl ??
      (typeof pathsBase === 'string' ? pathsBase : path.dirname(project.path));
    return Object.fromEntries(
      Object.entries(paths ?? {}).map(([alias, targets]) => [
        alias,
        targets.map((target) => path.resolve(base, target)),
      ]),
    );
  }

  /**
   * The project's `paths` made absolute, with those of the `.nuxt` tsconfig it extends that its own
   * `paths` replace under them, since TypeScript does not merge `paths`.
   *
   * @param ts - The compiler.
   * @param project - The project.
   * @returns The paths.
   */
  public static restoredPaths(ts: TS, project: Project): PathMap {
    const own = TsconfigProjects.paths(project);
    if (NUXT_BUILD_DIR_PATTERN.test(project.path)) {
      return own;
    }
    const generated = TsconfigProjects.generatedBase(
      ts,
      project.path,
      new Set([project.path]),
    );
    if (!generated) {
      return own;
    }
    const replaced = Object.fromEntries(
      Object.entries(
        TsconfigProjects.paths(TsconfigProjects.parse(ts, generated, false)),
      ).filter(([alias]) => !(alias in own)),
    );
    return { ...replaced, ...own };
  }

  /**
   * The project that compiles `file`: the first referenced project that includes it, else the
   * root tsconfig.
   *
   * @param file - A source file.
   * @returns Its project.
   */
  public resolve(file: string): Project | undefined {
    return (
      this.projects.find((project) =>
        project.parsed.fileNames.some(
          (name) => path.resolve(name) === path.resolve(file),
        ),
      ) ?? this.root
    );
  }

  /**
   * The files of every referenced project, single-file components included.
   *
   * @returns The files.
   */
  public referencedFiles(): readonly string[] {
    return this.projects.flatMap(
      (project) =>
        TsconfigProjects.parse(this.ts, project.path, true).parsed.fileNames,
    );
  }

  /**
   * The `.nuxt` tsconfig that `file` extends, directly or through the tsconfigs it extends.
   *
   * @param ts - The compiler.
   * @param file - The tsconfig.
   * @param seen - The tsconfigs already followed.
   * @returns The generated tsconfig, when there is one.
   */
  private static generatedBase(
    ts: TS,
    file: string,
    seen: ReadonlySet<string>,
  ): string | undefined {
    const raw: unknown = ts.readConfigFile(file, (name) =>
      ts.sys.readFile(name),
    ).config;
    const extended = isRecord(raw) ? raw.extends : undefined;
    const targets = [extended ?? []]
      .flat()
      .filter((target): target is string => typeof target === 'string');
    return targets.reduceRight<string | undefined>((found, target) => {
      const resolved = found
        ? undefined
        : TsconfigProjects.resolveExtends(ts, target, path.dirname(file));
      if (found || !resolved || seen.has(resolved)) {
        return found;
      }
      return NUXT_BUILD_DIR_PATTERN.test(resolved)
        ? resolved
        : TsconfigProjects.generatedBase(
            ts,
            resolved,
            new Set([...seen, resolved]),
          );
    }, undefined);
  }

  /**
   * The tsconfig an `extends` entry of a tsconfig in `from` names.
   *
   * @param ts - The compiler.
   * @param target - The entry.
   * @param from - The tsconfig's directory.
   * @returns The tsconfig, when it exists.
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
   * Every project `project` references, transitively, each once, ordered by {@link rank}.
   *
   * @param ts - The compiler.
   * @param project - The project.
   * @param seen - The projects already listed.
   * @returns The projects.
   */
  private static allReferenced(
    ts: TS,
    project: Project,
    seen: ReadonlySet<string>,
  ): Project[] {
    return TsconfigProjects.referenced(ts, project)
      .reduce<readonly Project[]>((listed, referenced) => {
        if (
          seen.has(referenced.path) ||
          listed.some((known) => known.path === referenced.path)
        ) {
          return listed;
        }
        return [
          ...listed,
          referenced,
          ...TsconfigProjects.allReferenced(
            ts,
            referenced,
            new Set([
              ...seen,
              ...listed.map((known) => known.path),
              referenced.path,
            ]),
          ),
        ];
      }, [])
      .toSorted(
        (a, b) => TsconfigProjects.rank(a.path) - TsconfigProjects.rank(b.path),
      );
  }

  /**
   * The projects `project` references directly, ordered by {@link rank}.
   *
   * @param ts - The compiler.
   * @param project - The project.
   * @returns The projects that exist.
   */
  private static referenced(ts: TS, project: Project): Project[] {
    return (project.parsed.projectReferences ?? [])
      .flatMap((reference) => {
        const target = path.resolve(path.dirname(project.path), reference.path);
        const config = target.endsWith('.json')
          ? target
          : path.join(target, 'tsconfig.json');
        return ts.sys.fileExists(config)
          ? [TsconfigProjects.parse(ts, config, false)]
          : [];
      })
      .toSorted(
        (a, b) => TsconfigProjects.rank(a.path) - TsconfigProjects.rank(b.path),
      );
  }

  /**
   * The order of a project: the module's own first, then those Nuxt generates, the app's last.
   *
   * @param file - The project's tsconfig.
   * @returns Its rank.
   */
  private static rank(file: string): number {
    if (!NUXT_BUILD_DIR_PATTERN.test(file)) {
      return 0;
    }
    return APP_TSCONFIG_PATTERN.test(file) ? 2 : 1;
  }
}
