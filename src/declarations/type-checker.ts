import path from 'node:path';

import {
  CONSUMER_COMPILER_OPTIONS,
  SOURCE_ROOT,
  TEST_FILE_GLOBS,
} from '../defaults.js';
import { matchesAnyGlob } from '../glob.js';
import { posixPath } from '../posix-path.js';
import { PackageResolver } from '../resolve.js';
import { Tsconfig } from '../tsconfig.js';
import type { TS } from '../tsconfig.js';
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

/**
 * The type checks of a module: its sources, as `tsc -p` checks them, and its written declarations,
 * as a consumer reads them. Declaration emitters report only the errors that stop an emit; a wrong
 * type (`const x: number = "s"`) emits fine, so the build checks the program itself.
 */
export class TypeChecker {
  /**
   * @param root - The module's directory.
   * @param tsconfig - The tsconfig it is typed with.
   * @param overrides - The compiler options the declarations are emitted under, on top.
   */
  public constructor(
    private readonly root: string,
    private readonly tsconfig: string,
    private readonly overrides: CompilerOverrides = {},
  ) {}

  /**
   * Whether `file` is a test under `sourceRoot` (relative to `root`).
   *
   * @param root - The module's directory.
   * @param sourceRoot - The source root, relative to `root`.
   * @param file - An absolute file.
   * @returns Whether it is a test.
   */
  public static isSourceTest(
    root: string,
    sourceRoot: string,
    file: string,
  ): boolean {
    const relativePath = posixPath(
      path.relative(path.resolve(root, sourceRoot), file),
    );
    return (
      !relativePath.startsWith('..') &&
      matchesAnyGlob(relativePath, TEST_FILE_GLOBS)
    );
  }

  /**
   * The type errors of the sources, option and global diagnostics included, with the tests under
   * the source root left out: they are never shipped.
   *
   * @param sourceRoot - The source root, relative to the module's directory.
   * @returns The errors, formatted relative to the module's directory.
   */
  public async sourceErrors(
    sourceRoot: string = SOURCE_ROOT,
  ): Promise<readonly string[]> {
    const ts = await new PackageResolver(this.root).typescript();
    const project = this.project(ts);
    const program = ts.createProgram({
      rootNames: project.fileNames.filter(
        (file) => !TypeChecker.isSourceTest(this.root, sourceRoot, file),
      ),
      options: project.options,
      host: ts.createCompilerHost(project.options),
    });
    return this.errors(ts, [
      ...project.errors,
      ...ts.getPreEmitDiagnostics(program),
    ]);
  }

  /**
   * The type errors of written declaration files, checked without `skipLibCheck`: a declaration
   * bundler can emit a reference to a name it never declares, which compiles to `any` under
   * `skipLibCheck`. Only errors inside `outDir` count.
   *
   * @param outDir - The output directory.
   * @param files - The absolute declaration files.
   * @returns The errors, formatted relative to the module's directory.
   */
  public async declarationErrors(
    outDir: string,
    files: readonly string[],
  ): Promise<readonly string[]> {
    if (files.length === 0) {
      return [];
    }
    const ts = await new PackageResolver(this.root).typescript();
    const options: CompilerOptions = {
      ...Object.fromEntries(
        Object.entries(this.project(ts).options).filter(
          ([key]) => !PLACEMENT_OPTIONS.has(key),
        ),
      ),
      skipLibCheck: false,
    };
    const program = ts.createProgram(files, options);
    return this.errors(
      ts,
      program
        .getSourceFiles()
        .filter(
          (file) =>
            !path
              .relative(path.resolve(outDir), file.fileName)
              .startsWith('..'),
        )
        .flatMap((file) => [
          ...program.getSyntacticDiagnostics(file),
          ...program.getSemanticDiagnostics(file),
        ]),
    );
  }

  /**
   * The tsconfig's options and files, as a consumer resolves dependencies, with the overrides on
   * top, for checking only.
   *
   * @param ts - The compiler.
   * @returns The parsed project.
   */
  private project(ts: TS): ParsedCommandLine {
    return new Tsconfig(this.tsconfig).parse(ts, {
      ...CONSUMER_COMPILER_OPTIONS,
      // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- the overrides are compiler options the user wrote in their own config, and TypeScript offers no check that their values are the ones it expects
      ...(this.overrides as CompilerOptions),
      noEmit: true,
      composite: false,
      incremental: false,
    });
  }

  /**
   * The diagnostics that are errors, formatted relative to the module's directory.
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
        (diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error,
      )
      .map((diagnostic) => ts.formatDiagnostic(diagnostic, host).trimEnd())
      .toArray();
  }
}
