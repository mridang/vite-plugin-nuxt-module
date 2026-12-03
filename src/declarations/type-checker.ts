import path from 'node:path';

import { UNRESOLVED_MODULE_CODES } from '../defaults.js';
import { PackageResolver } from '../resolve.js';
import { Tsconfig } from '../tsconfig.js';
import { AppTypes } from './app-types.js';
import { ProgramFiles } from './program-files.js';
import { SourceHost } from './source-host.js';
import type { TS } from '../tsconfig.js';
import type { VueTools } from './vue.js';
import type {
  CompilerOptions,
  Diagnostic,
  FormatDiagnosticsHost,
  ParsedCommandLine,
} from 'typescript';

/** Compiler options a declaration step overrides on top of a tsconfig's. */
export type CompilerOverrides = Readonly<Record<string, unknown>>;

/** The compiler options that place files, dropped when written declarations are checked. */
const PLACEMENT_OPTIONS: ReadonlySet<string> = new Set([
  'rootDir',
  'declarationDir',
  'outDir',
]);

/** A "cannot find module" message about a relative specifier: a file of the output itself. */
const RELATIVE_SPECIFIER_MESSAGE_PATTERN = /['"]\.\.?\//u;

/**
 * The type checks of a module: what it ships, and its written declarations as a consumer reads
 * them. Declaration emitters report only the errors that stop an emit; a wrong type
 * (`const x: number = "s"`) emits fine, so the build checks the program itself.
 *
 * Both checks see the ambient declarations the tsconfig includes: the module's own shims and the
 * types `nuxi prepare` generates into `.nuxt` (`#app`, `#imports`, the augmentations Nuxt writes
 * for the app, such as `vue-router`'s typed routes). Those are what a consuming app supplies, so a
 * declaration that names them is typed the way the app reads it. An import of a `#build/*`
 * template, which Nuxt generates per app and no module build can resolve, is not an error.
 */
export class TypeChecker {
  /**
   * @param root - The module's directory.
   * @param tsconfig - The tsconfig it is typed with.
   * @param overrides - The compiler options the declarations are emitted under, on top.
   * @param vue - Vue's language tools, when the module ships `.vue` files: the check then reads
   *   them, and a `.ts` file's import of one, as `vue-tsc` does.
   */
  public constructor(
    private readonly root: string,
    private readonly tsconfig: string,
    private readonly overrides: CompilerOverrides = {},
    private readonly vue?: VueTools,
  ) {}

  /**
   * The type errors of what the module ships. The program holds everything the tsconfig includes,
   * so the sources are typed the way `tsc -p` types them (its ambient declarations, the files
   * that augment a type), but only the errors in `sources` and the files they import count, with
   * option and global diagnostics: what the tsconfig includes that nothing shipped imports (tests,
   * a playground, docs) is never shipped, so its errors do not fail the build.
   *
   * @param sources - The absolute files the module ships from (its entries and runtime files).
   * @param outputs - Each entry's absolute output file, mapped to its source (see {@link SourceHost}).
   * @returns The errors, formatted relative to the module's directory.
   */
  public async sourceErrors(
    sources: readonly string[],
    outputs: ReadonlyMap<string, string> = new Map(),
  ): Promise<readonly string[]> {
    const ts = await this.compiler();
    const project = this.project(ts);
    const createProgram = this.vue
      ? this.vue.createProgram(this.tsconfig)
      : ts.createProgram;
    const options: CompilerOptions = this.vue
      ? { ...project.options, allowNonTsExtensions: true }
      : project.options;
    const host = new SourceHost(ts, options, outputs).create();
    const shipped = ProgramFiles.reachable(
      createProgram({ rootNames: sources, options, host }),
    );
    const program = createProgram({
      rootNames: [...new Set([...project.fileNames, ...sources])],
      options,
      host,
    });
    return this.errors(ts, [
      ...project.errors,
      ...program.getOptionsDiagnostics(),
      ...program.getGlobalDiagnostics(),
      ...ProgramFiles.diagnostics(program, shipped, options),
    ]);
  }

  /**
   * The type errors of written declaration files, checked without `skipLibCheck`: a declaration
   * bundler can emit a reference to a name it never declares, which compiles to `any` under
   * `skipLibCheck`. Only errors in the declarations `files` reach inside `outDir` count. Of the
   * declarations written file by file (the runtime's, and those of the sources it imports from
   * outside it), only a relative import that does not resolve counts: a file the output should
   * hold and does not, which a consumer reads as `any`. Packages and aliases are the consuming
   * app's to resolve. A relative import of any written declaration that resolves outside `outDir`
   * (`import("../../node_modules/vue")`) is an error too: it resolves only on the build machine.
   *
   * @param outDir - The output directory.
   * @param files - The absolute declaration files of the entries.
   * @param perFile - The absolute declaration files written file by file.
   * @returns The errors, formatted relative to the module's directory.
   */
  public async declarationErrors(
    outDir: string,
    files: readonly string[],
    perFile: readonly string[] = [],
  ): Promise<readonly string[]> {
    if (files.length === 0 && perFile.length === 0) {
      return [];
    }
    const ts = await this.compiler();
    const project = this.project(ts);
    const options: CompilerOptions = {
      ...Object.fromEntries(
        Object.entries(project.options).filter(
          ([key]) => !PLACEMENT_OPTIONS.has(key),
        ),
      ),
      skipLibCheck: false,
    };
    const program = ts.createProgram(
      [...files, ...perFile, ...AppTypes.ambient(project)],
      options,
    );
    const written = new Set(
      [...ProgramFiles.reachable(ts.createProgram(files, options))].filter(
        (file) => !path.relative(path.resolve(outDir), file).startsWith('..'),
      ),
    );
    const unresolved = perFile
      .filter((file) => !written.has(file))
      .flatMap((file) => {
        const source = program.getSourceFile(file);
        return source
          ? program
              .getSemanticDiagnostics(source)
              .filter(
                (diagnostic) =>
                  UNRESOLVED_MODULE_CODES.has(diagnostic.code) &&
                  RELATIVE_SPECIFIER_MESSAGE_PATTERN.test(
                    ts.flattenDiagnosticMessageText(
                      diagnostic.messageText,
                      '\n',
                    ),
                  ),
              )
          : [];
      });
    const escaping = [...written, ...perFile].flatMap((file) =>
      ts
        .preProcessFile(program.getSourceFile(file)?.text ?? '', true, true)
        .importedFiles.map(({ fileName }) => fileName)
        .filter((specifier) => {
          const resolved = ts.isExternalModuleNameRelative(specifier)
            ? ts.resolveModuleName(specifier, file, options, ts.sys)
                .resolvedModule?.resolvedFileName
            : undefined;
          return (
            resolved !== undefined &&
            path.relative(path.resolve(outDir), resolved).startsWith('..')
          );
        })
        .map(
          (specifier) =>
            `${path.relative(this.root, file)}: error: "${specifier}" resolves outside the output`,
        ),
    );
    return [
      ...this.errors(ts, [
        ...ProgramFiles.diagnostics(program, written, { declaration: false }),
        ...unresolved,
      ]),
      ...escaping,
    ];
  }

  /**
   * The compiler the checks run on: `vue-tsc`'s when the module ships `.vue` files, else the
   * module's own.
   *
   * @returns The compiler.
   */
  private async compiler(): Promise<TS> {
    return this.vue?.ts ?? new PackageResolver(this.root).typescript();
  }

  /**
   * The tsconfig's options and files, with the overrides on top (their paths over its own), for
   * checking only.
   *
   * @param ts - The compiler.
   * @returns The parsed project.
   */
  private project(ts: TS): ParsedCommandLine {
    const tsconfig = new Tsconfig(this.tsconfig);
    return tsconfig.parse(ts, {
      // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- the overrides are compiler options the user wrote in their own config, and TypeScript offers no check that their values are the ones it expects
      ...(tsconfig.overridden(ts, this.overrides) as CompilerOptions),
      noEmit: true,
      composite: false,
      incremental: false,
    });
  }

  /**
   * The diagnostics that are errors, an import of an app template aside, formatted relative to
   * the module's directory.
   *
   * @param ts - The compiler.
   * @param diagnostics - The diagnostics.
   * @returns The formatted errors.
   */
  private errors(
    ts: TS,
    diagnostics: readonly Diagnostic[],
  ): readonly string[] {
    const host: FormatDiagnosticsHost = {
      getCanonicalFileName: (file) => file,
      getCurrentDirectory: () => this.root,
      getNewLine: () => '\n',
    };
    return diagnostics
      .values()
      .filter(
        (diagnostic) =>
          diagnostic.category === ts.DiagnosticCategory.Error &&
          !AppTypes.isTemplateImport(ts, diagnostic) &&
          !AppTypes.isGenerated(diagnostic),
      )
      .map((diagnostic) => ts.formatDiagnostic(diagnostic, host).trimEnd())
      .toArray();
  }
}
