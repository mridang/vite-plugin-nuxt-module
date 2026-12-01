import type { TS } from '../tsconfig.js';
import type { CompilerHost, CompilerOptions, Extension } from 'typescript';

/**
 * The compiler host the source check runs on. An import that resolves to the build output of one
 * of the module's own entries (`~/dist/module.mjs`, through a path alias) resolves to that
 * entry's source instead: the check runs before the entry's declaration is written, so the
 * output it would read is the bundled JavaScript, which names none of the entry's types.
 */
export class SourceHost {
  /**
   * @param ts - The compiler.
   * @param options - The program's options.
   * @param outputs - Each entry's absolute output file, mapped to its source file.
   */
  public constructor(
    private readonly ts: TS,
    private readonly options: CompilerOptions,
    private readonly outputs: ReadonlyMap<string, string>,
  ) {}

  /**
   * The host.
   *
   * @returns A compiler host that redirects imports of the entries' outputs.
   */
  public create(): CompilerHost {
    const { ts, outputs, options: hostOptions } = this;
    const base = ts.createCompilerHost(hostOptions);
    if (outputs.size === 0) {
      return base;
    }
    return {
      ...base,
      resolveModuleNameLiterals: (
        literals,
        containingFile,
        redirectedReference,
        options,
        containingSourceFile,
      ) =>
        literals.map((literal) => {
          const resolved = ts.resolveModuleName(
            literal.text,
            containingFile,
            options,
            base,
            undefined,
            redirectedReference,
            ts.getModeForUsageLocation(containingSourceFile, literal, options),
          );
          const file = resolved.resolvedModule?.resolvedFileName;
          const source = file === undefined ? undefined : outputs.get(file);
          return source === undefined
            ? resolved
            : {
                resolvedModule: {
                  resolvedFileName: source,
                  extension: SourceHost.extensionOf(ts, source),
                  isExternalLibraryImport: false,
                },
              };
        }),
    };
  }

  /**
   * The extension TypeScript files a source under.
   *
   * @param ts - The compiler.
   * @param file - A source file.
   * @returns Its extension.
   */
  private static extensionOf(ts: TS, file: string): Extension {
    const extensions: readonly (readonly [string, Extension])[] = [
      ['.d.ts', ts.Extension.Dts],
      ['.mts', ts.Extension.Mts],
      ['.cts', ts.Extension.Cts],
      ['.tsx', ts.Extension.Tsx],
      ['.ts', ts.Extension.Ts],
      ['.jsx', ts.Extension.Jsx],
      ['.mjs', ts.Extension.Mjs],
      ['.cjs', ts.Extension.Cjs],
    ];
    return (
      extensions.find(([suffix]) => file.endsWith(suffix))?.[1] ??
      ts.Extension.Js
    );
  }
}
