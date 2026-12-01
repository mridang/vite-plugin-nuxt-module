import path from 'node:path';

import type { CompilerOptions, Diagnostic, Program } from 'typescript';

/** The files of a TypeScript program a check counts, and their diagnostics. */
export class ProgramFiles {
  /**
   * The files a program holds outside `node_modules`: what its roots reach.
   *
   * @param program - The program.
   * @returns The absolute files.
   */
  public static reachable(program: Program): ReadonlySet<string> {
    return new Set(
      program
        .getSourceFiles()
        .map((file) => file.fileName)
        .filter((file) => !file.includes(`${path.sep}node_modules${path.sep}`)),
    );
  }

  /**
   * The syntactic, semantic and (when declarations are emitted) declaration diagnostics of
   * `files` in `program`.
   *
   * @param program - The program.
   * @param files - The files whose diagnostics count.
   * @param options - The program's options.
   * @returns The diagnostics.
   */
  public static diagnostics(
    program: Program,
    files: ReadonlySet<string>,
    options: Pick<CompilerOptions, 'declaration'>,
  ): readonly Diagnostic[] {
    return program
      .getSourceFiles()
      .filter((file) => files.has(file.fileName))
      .flatMap((file) => [
        ...program.getSyntacticDiagnostics(file),
        ...program.getSemanticDiagnostics(file),
        ...(options.declaration ? program.getDeclarationDiagnostics(file) : []),
      ]);
  }
}
