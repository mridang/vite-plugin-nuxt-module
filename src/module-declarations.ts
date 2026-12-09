import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { transform } from 'rolldown/utils';

import { exists, firstFound } from './exists.js';
import { ModuleCode, NODE_MODULES_PATTERN } from './module-code.js';
import { ModuleSpecifiers } from './module-specifiers.js';
import { PackageResolver } from './resolve.js';
import { RestoredImports } from './restored-imports.js';
import { SelfPaths } from './self-paths.js';
import { SourceTypes } from './source-types.js';
import { TsconfigProjects } from './tsconfig-projects.js';
import type { PathMap } from './self-paths.js';
import type { Project } from './tsconfig-projects.js';
import type { TS } from './tsconfig.js';
import type TypeScript from 'typescript';

/** Aliases of files generated for the local app, which declarations do not follow. */
const BUILD_ALIAS_PATTERN = /^#(?:build|internal)(?:\/|$)/u;
/** The alias of Nuxt's server route table, which its fetch types import. */
const SERVER_ROUTES_ALIAS = '#build/server-routes';
/** A path inside a `.nuxt` directory. */
const NUXT_DIR_PATTERN = /[\\/]\.nuxt(?:[\\/]|$)/u;
/** A path relative to the module root that starts in its `.nuxt`. */
const OWN_NUXT_DIR_PATTERN = /^\.nuxt(?:[\\/]|$)/u;
/** A diagnostic's file and position at the start of a formatted error. */
const ERROR_LOCATION_PATTERN = /^([^\s():][^():]*)(?:\((\d+),(\d+)\))?: /u;
/** The codes TypeScript 7 reports where TypeScript 6 reports another code of the same class. */
const REMAPPED_CODES: ReadonlyMap<number, number> = new Map([
  [2883, 2742],
  [9013, 9007],
]);
/** The codes of files a content mapper could not map. */
const MAPPER_RANGES: readonly (readonly [number, number])[] = [
  [18_065, 18_073],
  [18_075, 18_079],
  [18_081, 18_083],
  [18_099, 18_099],
  [18_118, 18_123],
];
/** The codes of declaration emit errors. */
const EMIT_CODES: ReadonlySet<number> = new Set([2527, 4118, 5088, 7056]);
/** The ranges of declaration emit error codes. */
const EMIT_RANGES: readonly (readonly [number, number])[] = [
  [4000, 4103],
  [4106, 4108],
];
/** The ranges of the codes of errors in declarations TypeScript can name, and of isolated declarations. */
const DECLARATION_RANGES: readonly (readonly [number, number])[] = [
  [2742, 2742],
  [9005, 9039],
];
/** The extension of a declaration file, with its format (`m`, `c` or none). */
const DECLARATION_EXTENSION_PATTERN = /\.d\.([cm]?)ts$/u;
/** The compiler options a declaration-only program leaves unset. */
const CLEARED_OPTIONS: ReadonlySet<string> = new Set([
  'pathsBasePath',
  'tsBuildInfoFile',
  'outDir',
  'declarationDir',
]);
/** What `#build/server-routes` resolves to when the module's `.nuxt` has no route table. */
const SERVER_ROUTES_STUB = `import type { AnyHTTPMethod, TypedFetchErrorBody, TypedFetchMethods, TypedFetchRequestBody, TypedFetchRequestHeaders, TypedFetchRequestQuery, TypedFetchRequires, TypedFetchResponseBody, TypedFetchResponseHeaders, ValidFetchInput } from 'nuxt/app'

export interface GeneratedServerRoutes {}

export type Path = never

export type ValidInput<Path_, Method extends AnyHTTPMethod = 'GET'> = ValidFetchInput<GeneratedServerRoutes, Path_, Method>

export type Response<Path_, Method extends AnyHTTPMethod = 'GET'> = TypedFetchResponseBody<GeneratedServerRoutes, Path_, Method>

export type Methods<Path_> = TypedFetchMethods<GeneratedServerRoutes, Path_>

export type ResponseHeaders<Path_, Method extends AnyHTTPMethod = 'GET'> = TypedFetchResponseHeaders<GeneratedServerRoutes, Path_, Method>

export type ErrorBody<Path_, Method extends AnyHTTPMethod = 'GET'> = TypedFetchErrorBody<GeneratedServerRoutes, Path_, Method>

export type RequestBody<Path_, Method extends AnyHTTPMethod = 'GET', Fallback = BodyInit | null> = TypedFetchRequestBody<GeneratedServerRoutes, Path_, Method, Fallback>

export type RequestQuery<Path_, Method extends AnyHTTPMethod = 'GET', Fallback = Record<string, unknown>> = TypedFetchRequestQuery<GeneratedServerRoutes, Path_, Method, Fallback>

export type RequestHeaders<Path_, Method extends AnyHTTPMethod = 'GET', Fallback = HeadersInit> = TypedFetchRequestHeaders<GeneratedServerRoutes, Path_, Method, Fallback>

export type Requires<Path_, Method extends AnyHTTPMethod, Field extends 'body' | 'query' | 'headers'> = TypedFetchRequires<GeneratedServerRoutes, Path_, Method, Field>

export type StrictFetchPaths = false

export type RouteTypesEngine = 'generated'

export type ParamsAlias = false
`;

/** The declarations of a set of files, and the errors emitting them reported. */
interface Emitted {
  readonly declarations: ReadonlyMap<string, string>;
  readonly errors: readonly string[];
}

/** What {@link ModuleDeclarations.write} declares. */
export interface ModuleDeclarationsInput {
  /** The project the module's entry is compiled with. */
  readonly project: Project;
  /** The module's source entry. */
  readonly entry: string;
  /** The module code files to start from: the bundled entries and the sources of the package's subpaths. */
  readonly roots: readonly string[];
  /** The paths that map the module's package to its sources. */
  readonly paths: PathMap;
  /** A declaration file that imports each package the referenced projects import, when there is one. */
  readonly imports?: string;
}

/**
 * The declarations of module code that `nuxt-module-build prepare` (`@nuxt/module-builder` 2)
 * writes into `.nuxt/module-builder/declarations`, which the app, server and shared parts read for
 * the module's own package name: each file the entries reach through their declarations, emitted by
 * TypeScript without type-checking (`noCheck`), or by oxc when the project sets
 * `isolatedDeclarations`.
 */
export class ModuleDeclarations {
  /**
   * @param ts - The compiler.
   * @param root - The module root.
   * @param dir - Where the declarations are written.
   */
  public constructor(
    private readonly ts: TS,
    private readonly root: string,
    private readonly dir: string,
  ) {}

  /**
   * A declaration file that imports each installed package the files of the referenced projects
   * import, one specifier per package, so a program over one of those projects names their types
   * by package in declarations.
   *
   * @param root - The module root.
   * @param projects - The module's tsconfigs.
   * @returns The file, or `undefined` when the root tsconfig references no project.
   */
  public static async dependencyImports(
    root: string,
    projects: TsconfigProjects,
  ): Promise<string | undefined> {
    if (projects.projects.length === 0) {
      return undefined;
    }
    const files = [
      ...new Set(
        projects
          .referencedFiles()
          .filter((file) => ModuleCode.isModuleFile(file, root)),
      ),
    ].toSorted((a, b) => Number(a > b) - Number(a < b));
    const resolver = new PackageResolver(root);
    const found = await Promise.all(
      files.map(async (file) => {
        const source = await readFile(file, 'utf8').catch(() => '');
        return ModuleSpecifiers.of(source, file).flatMap(({ specifier }) => {
          const name = ModuleSpecifiers.packageName(specifier);
          return name ? [[name, specifier] as const] : [];
        });
      }),
    );
    const pairs = found.flat();
    const first = [...new Set(pairs.map(([name]) => name))];
    // The specifier each package is first imported with: later pairs are set first and overwritten.
    const firstSpecifier = new Map(pairs.toReversed());
    const installed = await Promise.all(
      first.map(async (name) => (await resolver.directory(name)) !== undefined),
    );
    const specifiers = first.flatMap((name, index) =>
      installed[index] ? [firstSpecifier.get(name) ?? name] : [],
    );
    return ModuleDeclarations.cached(
      root,
      '.d.ts',
      [
        ...specifiers.map(
          (specifier) => `import type {} from '${specifier}'\n`,
        ),
        'export {}\n',
      ].join(''),
    );
  }

  /**
   * Writes the declarations of the module code that `input.roots` reach through their
   * declarations, and a `types.d.mts` over them with the module's type augmentations.
   *
   * @param input - What to declare.
   * @returns The errors of the files that could not be declared; the others are written.
   */
  public async write(input: ModuleDeclarationsInput): Promise<string[]> {
    const { root, dir } = this;
    await SourceTypes.write(
      dir,
      input.entry,
      path.join(dir, path.relative(root, input.entry)),
    );
    const isModuleCode = (file: string): boolean =>
      ModuleCode.isSourceScript(file) &&
      ModuleCode.isModuleFile(file, root) &&
      !OWN_NUXT_DIR_PATTERN.test(path.relative(root, file));
    const isolated = input.project.parsed.options.isolatedDeclarations === true;
    const program = await this.program(input, [
      ...input.roots,
      ...(input.imports ? [input.imports] : []),
    ]);
    const targetOf = async (
      specifier: string,
      source: string,
    ): Promise<string | undefined> =>
      (ModuleSpecifiers.isRelative(specifier)
        ? await ModuleCode.probe(path.resolve(path.dirname(source), specifier))
        : undefined) ?? program.resolve(specifier, source);
    const declare = async (
      pending: readonly string[],
      seen: ReadonlySet<string>,
    ): Promise<{
      readonly declarations: readonly (readonly [string, string])[];
      readonly errors: readonly string[];
    }> => {
      if (pending.length === 0) {
        return { declarations: [], errors: [] };
      }
      const result = isolated
        ? await this.isolated(pending)
        : await program.emit(pending);
      const reached = await Promise.all(
        Array.from(result.declarations, async ([source, text]) =>
          Promise.all(
            ModuleSpecifiers.of(text).map(async ({ specifier }) => {
              const target = await targetOf(specifier, source);
              return target ? path.normalize(target) : undefined;
            }),
          ),
        ),
      );
      const next = [
        ...new Set(
          reached
            .flat()
            .filter(
              (file): file is string =>
                file !== undefined && isModuleCode(file) && !seen.has(file),
            ),
        ),
      ];
      const rest = await declare(next, new Set([...seen, ...next]));
      return {
        declarations: [
          ...Array.from(
            result.declarations,
            ([source, text]) => [path.normalize(source), text] as const,
          ),
          ...rest.declarations,
        ],
        errors: [...result.errors, ...rest.errors],
      };
    };
    const roots = [
      ...new Set(input.roots.map((file) => path.normalize(file))),
    ].filter((file) => isModuleCode(file));
    const declared = await declare(roots, new Set(roots));
    const declarations = new Map(declared.declarations);
    const emitted = new Map(
      Array.from(declarations.keys(), (source) => [
        source,
        SelfPaths.declarationFile(root, dir, source),
      ]),
    );
    const replacement = (
      specifier: string,
      output: string,
      target: string | undefined,
    ): string | undefined => {
      const declaration = target
        ? emitted.get(path.normalize(target))
        : undefined;
      if (declaration) {
        return ModuleDeclarations.asScript(
          ModuleCode.relativeSpecifier(output, declaration),
        );
      }
      return ModuleSpecifiers.isRelative(specifier) && target
        ? ModuleDeclarations.asScript(
            ModuleCode.relativeSpecifier(output, target),
          )
        : undefined;
    };
    await Promise.all(
      Array.from(declarations, async ([source, text]) => {
        const output = emitted.get(source) ?? source;
        const replacements = new Map(
          await Promise.all(
            ModuleSpecifiers.of(text, output).map(
              async ({ specifier }) =>
                [
                  specifier,
                  replacement(
                    specifier,
                    output,
                    await targetOf(specifier, source),
                  ),
                ] as const,
            ),
          ),
        );
        const code = ModuleSpecifiers.rewrite(
          text,
          (specifier) => replacements.get(specifier),
          output,
        );
        await mkdir(path.dirname(output), { recursive: true });
        await writeFile(output, code);
      }),
    );
    return [...declared.errors];
  }

  /**
   * A declaration file's specifier as the script it declares.
   *
   * @param specifier - The specifier of a declaration file.
   * @returns The specifier of its script.
   */
  private static asScript(specifier: string): string {
    return specifier.replace(DECLARATION_EXTENSION_PATTERN, '.$1js');
  }

  /**
   * The source files among `errors` with their positions, for the warning.
   *
   * @param root - The module root.
   * @param errors - The formatted errors.
   * @returns The files, each once.
   */
  public static sources(root: string, errors: readonly string[]): string[] {
    return [
      ...new Set(
        errors.flatMap((message) => {
          const [, file, line, column] =
            ERROR_LOCATION_PATTERN.exec(message) ?? [];
          const position = line ? `:${line}:${column}` : '';
          return file ? [`${path.resolve(root, file)}${position}`] : [];
        }),
      ),
    ];
  }

  /**
   * Writes `contents` to its content-addressed path in this package's cache directory under the
   * module's `node_modules`, unless it is already there.
   *
   * @param root - The module root.
   * @param extension - The file's extension.
   * @param contents - Its contents.
   * @returns The file.
   */
  private static async cached(
    root: string,
    extension: string,
    contents: string,
  ): Promise<string> {
    const file = path.join(
      root,
      'node_modules/.cache/vite-plugin-nuxt-module',
      `${createHash('sha256').update(contents).digest('hex').slice(0, 12)}${extension}`,
    );
    if (!(await exists(file))) {
      await mkdir(path.dirname(file), { recursive: true });
      const temporary = `${file}.${randomUUID()}`;
      await writeFile(temporary, contents);
      try {
        await rename(temporary, file);
      } catch (error: unknown) {
        await rm(temporary, { force: true });
        if (!(await exists(file))) {
          throw error;
        }
      }
    }
    return file;
  }

  /**
   * The declarations of `files` by oxc's isolated declarations.
   *
   * @param files - The files.
   * @returns Their declarations and errors.
   */
  private async isolated(files: readonly string[]): Promise<Emitted> {
    const results = await Promise.all(
      files.map(async (file) => ({
        file,
        result: await transform(file, await readFile(file, 'utf8'), {
          typescript: { declaration: {} },
        }),
      })),
    );
    return {
      declarations: new Map(
        results.flatMap(({ file, result }) =>
          result.declaration === undefined
            ? []
            : [[file, result.declaration] as const],
        ),
      ),
      errors: results.flatMap(({ file, result }) =>
        result.errors.map(
          (error) => `${path.relative(this.root, file)}: ${error.message}`,
        ),
      ),
    };
  }

  /**
   * A declaration-only program over every module file of the project plus `roots`, so ambient
   * declarations apply and inferred types are named by package. The project's `references` are
   * left out, so files of referenced projects are read from source. It does not type-check.
   *
   * @param input - What to declare.
   * @param roots - The extra root files.
   * @returns How to resolve specifiers with it and emit declarations of its files.
   */
  private async program(
    input: ModuleDeclarationsInput,
    roots: readonly string[],
  ): Promise<{
    readonly resolve: (
      specifier: string,
      importer: string,
    ) => string | undefined;
    readonly emit: (files: readonly string[]) => Promise<Emitted>;
  }> {
    const { ts, root } = this;
    const declaration = await this.declarationPaths(input);
    const { parsed } = input.project;
    const rootNames = [
      ...new Set([
        ...parsed.fileNames.filter((file) =>
          ModuleCode.isModuleFile(file, root),
        ),
        ...roots,
        ...(declaration.ambient ? [declaration.ambient] : []),
      ]),
    ];
    const options: TypeScript.CompilerOptions = {
      ...Object.fromEntries(
        Object.entries(parsed.options).filter(
          ([key]) => !CLEARED_OPTIONS.has(key),
        ),
      ),
      allowJs: true,
      allowImportingTsExtensions: true,
      paths: declaration.paths,
      declaration: true,
      emitDeclarationOnly: true,
      declarationMap: false,
      noEmit: false,
      isolatedDeclarations: false,
      noCheck: true,
      composite: false,
      incremental: false,
    };
    // Isolated declarations come from oxc, and need no program.
    const program =
      parsed.options.isolatedDeclarations === true
        ? undefined
        : ts.createProgram({ rootNames, options });
    return {
      resolve: (specifier, importer) =>
        ts.resolveModuleName(specifier, importer, options, ts.sys)
          .resolvedModule?.resolvedFileName,
      emit: async (files) => {
        const current = program ?? ts.createProgram({ rootNames, options });
        const written = new Map<string, string>();
        const diagnostics = files.flatMap((file) => {
          const source = current.getSourceFile(file);
          if (!source) {
            return [];
          }
          const syntactic = current
            .getSyntacticDiagnostics(source)
            .map((diagnostic) => [diagnostic, true] as const);
          const result = current.emit(
            source,
            (_name, text, _bom, _error, sources) => {
              const emittedFrom = sources?.[0]?.fileName;
              if (emittedFrom) {
                // eslint-disable-next-line functional/immutable-data -- collects what the compiler emits through its write callback
                written.set(emittedFrom, text);
              }
            },
            undefined,
            true,
          );
          return [
            ...syntactic,
            ...result.diagnostics.map(
              (diagnostic) => [diagnostic, false] as const,
            ),
          ];
        });
        const declarations = new Map(
          await Promise.all(
            Array.from(written, async ([file, text]) =>
              files.includes(file)
                ? ([
                    file,
                    RestoredImports.restore(
                      text,
                      file,
                      await readFile(file, 'utf8'),
                    ),
                  ] as const)
                : ([file, text] as const),
            ),
          ),
        );
        const reported = diagnostics.filter(([diagnostic, syntactic]) =>
          this.isReported(diagnostic, syntactic),
        );
        return {
          declarations,
          errors: [
            ...new Set(reported.map(([diagnostic]) => this.format(diagnostic))),
            ...files
              .filter(
                (file) =>
                  !declarations.has(file) &&
                  !reported.some(
                    ([diagnostic]) => diagnostic.file?.fileName === file,
                  ),
              )
              .map(
                (file) =>
                  `${path.relative(root, file)}: no declaration was emitted`,
              ),
          ],
        };
      },
    };
  }

  /**
   * The `paths` declarations are generated with: the project's own plus `input.paths`, without
   * aliases of files generated for the local app (`#build/*`, `#internal/*` and anything else
   * inside `.nuxt` apart from `#imports`), which are declared as ambient modules instead, and
   * without entries that map an installed package into `node_modules`, so TypeScript names it by
   * its package. `#build/server-routes` maps to the module's own route table, else a stub.
   *
   * @param input - What to declare.
   * @returns The paths, and the file that declares the left-out aliases.
   */
  private async declarationPaths(input: ModuleDeclarationsInput): Promise<{
    readonly paths: TypeScript.MapLike<string[]>;
    readonly ambient?: string;
  }> {
    const { ts, root } = this;
    const all = {
      ...TsconfigProjects.restoredPaths(ts, input.project),
      ...input.paths,
    };
    const resolver = new PackageResolver(root);
    const serverRoutes =
      (await this.serverRoutesTable(all)) ??
      (await ModuleDeclarations.cached(root, '.d.ts', SERVER_ROUTES_STUB));
    const kinds = await Promise.all(
      Object.entries(all).map(async ([alias, targets]) => {
        if (alias === SERVER_ROUTES_ALIAS) {
          return 'skipped';
        }
        if (
          BUILD_ALIAS_PATTERN.test(alias) ||
          (alias.startsWith('#') &&
            alias !== '#imports' &&
            targets.some((target) => NUXT_DIR_PATTERN.test(target)))
        ) {
          return 'ambient';
        }
        const name = ModuleSpecifiers.packageName(alias);
        return name &&
          targets.every((target) => NODE_MODULES_PATTERN.test(target)) &&
          (await resolver.directory(name)) !== undefined
          ? 'skipped'
          : 'mapped';
      }),
    );
    const entries = Object.entries(all);
    const ambient = entries.flatMap(([alias], index) =>
      kinds[index] === 'ambient' ? [alias] : [],
    );
    const paths = Object.fromEntries([
      [SERVER_ROUTES_ALIAS, [serverRoutes]] as const,
      ...entries.flatMap(([alias, targets], index) =>
        kinds[index] === 'mapped' ? [[alias, [...targets]] as const] : [],
      ),
    ]);
    return {
      paths: Object.fromEntries(
        Object.entries(paths).map(([alias, targets]) => [alias, [...targets]]),
      ),
      ...(ambient.length > 0 && {
        ambient: await ModuleDeclarations.cached(
          root,
          '.d.ts',
          ambient.map((alias) => `declare module '${alias}'\n`).join(''),
        ),
      }),
    };
  }

  /**
   * The module's own route table, which types the server routes it registers.
   *
   * @param paths - The paths.
   * @returns The table, when the module's `.nuxt` has one.
   */
  private async serverRoutesTable(
    paths: Readonly<Record<string, readonly string[]>>,
  ): Promise<string | undefined> {
    const candidates = [
      ...(paths[SERVER_ROUTES_ALIAS] ?? []),
      ...(paths['#build/*'] ?? []).map((target) =>
        target.replaceAll('*', 'server-routes'),
      ),
    ].map((target) => (target.endsWith('.d.ts') ? target : `${target}.d.ts`));
    return firstFound(candidates, async (file) =>
      ModuleCode.isInside(path.join(this.root, '.nuxt'), file) &&
      (await exists(file))
        ? file
        : undefined,
    );
  }

  /**
   * A diagnostic formatted as tsc prints it, with its file relative to the module root.
   *
   * @param diagnostic - The diagnostic.
   * @returns The text.
   */
  private format(diagnostic: TypeScript.Diagnostic): string {
    const { ts, root } = this;
    const prefix = `error TS${diagnostic.code}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')}`;
    if (!diagnostic.file || diagnostic.start === undefined) {
      return prefix;
    }
    const { line, character } = diagnostic.file.getLineAndCharacterOfPosition(
      diagnostic.start,
    );
    return `${path.relative(root, diagnostic.file.fileName)}(${line + 1},${character + 1}): ${prefix}`;
  }

  /**
   * Whether a diagnostic is reported: an error of parsing, or of declaration emit.
   *
   * @param diagnostic - The diagnostic.
   * @param syntactic - Whether it is a syntax error.
   * @returns Whether it is reported.
   */
  private isReported(
    diagnostic: TypeScript.Diagnostic,
    syntactic: boolean,
  ): boolean {
    if (diagnostic.category !== this.ts.DiagnosticCategory.Error) {
      return false;
    }
    if (syntactic) {
      return true;
    }
    const code = REMAPPED_CODES.get(diagnostic.code) ?? diagnostic.code;
    return (
      EMIT_CODES.has(code) ||
      [...DECLARATION_RANGES, ...MAPPER_RANGES, ...EMIT_RANGES].some(
        ([start, end]) => code >= start && code <= end,
      )
    );
  }
}
