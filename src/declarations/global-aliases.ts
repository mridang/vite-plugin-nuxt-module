import type { TS } from '../tsconfig.js';
import type TypeScript from 'typescript';

const GLOBAL_TYPE_PATTERN = /\bglobalThis\.([A-Za-z_$][\w$]*)/gu;

/**
 * Types a declaration names through a global alias. Nuxt's generated types re-export a package's
 * types into the global scope (`declare global { export type { EventHandler } from "h3" }`, for
 * Nitro's auto-imports), and TypeScript then writes such a type in an emitted declaration as
 * `globalThis.EventHandler`, which only an app with those generated types can read. A consumer
 * reads the package's type, which is how `mkdist` writes it: `import("h3").EventHandler`. A
 * re-export Nuxt writes as a path into `node_modules` (`from "../../node_modules/vue"`) names the
 * package TypeScript resolves that path to, since the path exists only on the build machine.
 */
export class GlobalAliases {
  /**
   * @param ts - The compiler.
   * @param program - The program the declarations were emitted from.
   */
  public constructor(
    private readonly ts: TS,
    private readonly program: TypeScript.Program,
  ) {}

  /**
   * `code` (an emitted declaration) with each `globalThis.<Name>` that a global re-export names
   * written as `import("<package>").<Name>`.
   *
   * @param code - The declaration.
   * @returns The rewritten declaration.
   */
  public rewrite(code: string): string {
    if (!code.includes('globalThis.')) {
      return code;
    }
    const globals = this.globals();
    return code.replaceAll(
      GLOBAL_TYPE_PATTERN,
      (match, name: string) => globals.get(name) ?? match,
    );
  }

  /**
   * The names the program's files re-export into the global scope, each mapped to the package
   * type it stands for.
   *
   * @returns Each name's `import("<package>").<Name>` form.
   */
  private globals(): ReadonlyMap<string, string> {
    const { ts, program } = this;
    return new Map(
      program
        .getSourceFiles()
        .flatMap((file) =>
          file.statements.filter((statement) =>
            ts.isModuleDeclaration(statement),
          ),
        )
        .filter(
          (declaration): declaration is TypeScript.ModuleDeclaration =>
            ts.isModuleDeclaration(declaration) &&
            declaration.name.text === 'global',
        )
        .flatMap((global) =>
          global.body && ts.isModuleBlock(global.body)
            ? global.body.statements.flatMap((inner) => this.reexports(inner))
            : [],
        ),
    );
  }

  /**
   * The names one statement of a global block re-exports from a package, by the package's name.
   *
   * @param statement - The statement.
   * @returns Each exported name and the package type it stands for.
   */
  private reexports(
    statement: TypeScript.Statement,
  ): readonly (readonly [string, string])[] {
    const { ts, program } = this;
    if (!ts.isExportDeclaration(statement)) {
      return [];
    }
    const { moduleSpecifier, exportClause } = statement;
    if (
      !moduleSpecifier ||
      !ts.isStringLiteral(moduleSpecifier) ||
      !exportClause ||
      !ts.isNamedExports(exportClause)
    ) {
      return [];
    }
    const written = moduleSpecifier.text;
    const from = ts.isExternalModuleNameRelative(written)
      ? (ts.resolveModuleName(
          written,
          moduleSpecifier.getSourceFile().fileName,
          program.getCompilerOptions(),
          ts.sys,
        ).resolvedModule?.packageId?.name ?? written)
      : written;
    return exportClause.elements.map(
      (element) =>
        [
          element.name.text,
          `import(${JSON.stringify(from)}).${(element.propertyName ?? element.name).text}`,
        ] as const,
    );
  }
}
