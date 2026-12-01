import path from 'node:path';

import {
  CONSUMER_COMPILER_OPTIONS,
  SOURCE_ROOT,
  TEST_FILE_GLOBS,
} from '../defaults.js';
import { posixPath } from '../entries.js';
import { matchesAnyGlob } from '../glob.js';
import { packageTypeScript } from '../resolve.js';
import { parsedTsconfig } from '../tsconfig.js';
import type { TS } from '../tsconfig.js';
import type { TypeCheck } from '../defaults.js';
import type {
  CompilerOptions,
  Diagnostic,
  FormatDiagnosticsHost,
  ParsedCommandLine,
} from 'typescript';

/** Where a relaxed type check (`typeCheck: "warn"`) reports what it finds. */
export type TypeCheckWarn = (message: string) => void;

/**
 * Reports a failed type check (`message`) the way `mode` asks: `strict` throws it, `warn` hands it
 * to `warn` and lets the build go on. `off` never gets here: the check does not run.
 */
export function reportTypeErrors(
  mode: TypeCheck,
  message: string,
  warn: TypeCheckWarn,
): void {
  if (mode === 'strict') {
    throw new Error(message);
  }
  warn(`${message}\n(reported only: typeCheck is "${mode}")`);
}

/** The default {@link TypeCheckWarn}: the console, where a build prints what it reports. */
export const consoleWarn: TypeCheckWarn = (message) => {
  console.warn(message);
};

/** `diagnostics` that are errors, formatted relative to `root`. */
function errors(
  ts: TS,
  root: string,
  diagnostics: readonly Diagnostic[],
): string[] {
  const host: FormatDiagnosticsHost = {
    getCanonicalFileName: (file) => file,
    getCurrentDirectory: () => root,
    getNewLine: () => '\n',
  };
  return diagnostics
    .values()
    .filter((d) => d.category === ts.DiagnosticCategory.Error)
    .map((d) => ts.formatDiagnostic(d, host).trimEnd())
    .toArray();
}

/** Compiler options a declaration step overrides on top of a tsconfig's. */
export type CompilerOverrides = Readonly<Record<string, unknown>>;

/**
 * The compiler options and files of `tsconfig`, as a consumer resolves dependencies, with the
 * options the declarations are emitted under (`overrides`) on top, for checking only.
 */
function checkedProject(
  ts: TS,
  tsconfig: string,
  overrides: CompilerOverrides = {},
): ParsedCommandLine {
  return parsedTsconfig(ts, tsconfig, {
    ...CONSUMER_COMPILER_OPTIONS,
    // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- the overrides are compiler options the user wrote in their own config, and TypeScript offers no check that their values are the ones it expects
    ...(overrides as CompilerOptions),
    noEmit: true,
    composite: false,
    incremental: false,
  });
}

/** Whether `file` is a test under `sourceRoot` (relative to `root`): {@link TEST_FILE_GLOBS}. */
export function isSourceTest(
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

/** Options of {@link sourceTypeErrors}. */
export interface SourceCheckOptions {
  /** The compiler options the declarations are emitted under, on top of the tsconfig's. */
  readonly overrides?: CompilerOverrides;
  /** The source root (relative to `root`) whose tests are left out (default `src`). */
  readonly sourceRoot?: string;
}

/**
 * The type errors of the package's sources under `tsconfig`, as `tsc -p` reports them (option and
 * global diagnostics included), with the tests under the source root left out: they are never
 * shipped, and every declaration mode leaves them out. Declaration emitters report only the errors
 * that stop an emit; a wrong type (`const x: number = "s"`) emits fine, so every declaration step
 * checks the program itself. It is checked under the options the declarations are emitted with
 * (`overrides`: the `paths` / `types` a framework hoists), since a tsconfig that sets `declaration`
 * adds the declaration diagnostics those options decide.
 */
export async function sourceTypeErrors(
  root: string,
  tsconfig: string,
  options: SourceCheckOptions = {},
): Promise<string[]> {
  const { overrides, sourceRoot = SOURCE_ROOT } = options;
  const ts = await packageTypeScript(root);
  const project = checkedProject(ts, tsconfig, overrides);
  const program = ts.createProgram({
    rootNames: project.fileNames.filter(
      (file) => !isSourceTest(root, sourceRoot, file),
    ),
    options: project.options,
    host: ts.createCompilerHost(project.options),
  });
  return errors(ts, root, [
    ...project.errors,
    ...ts.getPreEmitDiagnostics(program),
  ]);
}

/**
 * The type errors of written declaration files (`files`, absolute), checked as a consumer reads
 * them: a declaration bundler can emit a reference to a name it never declares (a namespace of a
 * merged module), which compiles to `any` under `skipLibCheck` and fails without it. Only errors
 * inside `outDir` count: the dependencies' own declarations are theirs to check. `overrides` are
 * the compiler options the declarations were emitted with on top of the tsconfig's.
 */
export async function declarationTypeErrors(
  root: string,
  tsconfig: string,
  outDir: string,
  files: readonly string[],
  overrides: CompilerOverrides = {},
): Promise<string[]> {
  if (files.length === 0) {
    return [];
  }
  const ts = await packageTypeScript(root);
  const { options } = checkedProject(ts, tsconfig, overrides);
  const emitOptions = {
    ...Object.fromEntries(
      Object.entries(options).filter(
        ([key]) => !['rootDir', 'declarationDir', 'outDir'].includes(key),
      ),
    ),
    skipLibCheck: false,
  } as CompilerOptions;
  const program = ts.createProgram(files, emitOptions);
  const own = program
    .getSourceFiles()
    .filter(
      (sf) =>
        !path.relative(path.resolve(outDir), sf.fileName).startsWith('..'),
    );
  return errors(
    ts,
    root,
    own.flatMap((sf) => [
      ...program.getSyntacticDiagnostics(sf),
      ...program.getSemanticDiagnostics(sf),
    ]),
  );
}
