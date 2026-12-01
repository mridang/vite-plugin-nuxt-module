import { readFile } from 'node:fs/promises';
import { transformWithOxc } from 'vite';

const SOURCE_MODULE_PATTERN = /\.(?:[cm]?tsx?|jsx)$/u;

/**
 * Transpiles the scripts the build writes file by file (the runtime and the sources it imports
 * from outside it) with Vite's Oxc transform, the way `mkdist` transpiles them with esbuild: with
 * the module's tsconfig, so what it sets (`useDefineForClassFields`, JSX) applies, JSX compiled
 * for Vue, and every import that only names types dropped, whatever `verbatimModuleSyntax` says,
 * so a type-only import leaves no side-effect import of a module the runtime never loads.
 */
export class ScriptTranspiler {
  /**
   * @param tsconfig - The module's tsconfig, when it has one.
   */
  public constructor(private readonly tsconfig: string | undefined) {}

  /**
   * One script, transpiled. Plain JavaScript is copied as it is.
   *
   * @param from - The absolute script.
   * @returns The JavaScript.
   */
  public async transpile(from: string): Promise<string> {
    const source = await readFile(from, 'utf8');
    if (!SOURCE_MODULE_PATTERN.test(from)) {
      return source;
    }
    return this.code(source, from, false);
  }

  /**
   * TypeScript or JSX code transpiled to JavaScript.
   *
   * @param source - The code.
   * @param filename - The file it is named after, whose extension gives its language.
   * @param keepUnusedImports - Keep imports that no value of the code uses, as a component's
   *   `<script setup>` needs: its template uses them, which the transform cannot see.
   * @returns The JavaScript.
   */
  public async code(
    source: string,
    filename: string,
    keepUnusedImports: boolean,
  ): Promise<string> {
    const { code } = await transformWithOxc(source, filename, {
      target: 'esnext',
      sourcemap: false,
      tsconfig: this.tsconfig,
      typescript: { onlyRemoveTypeImports: keepUnusedImports },
      jsx: { runtime: 'automatic', importSource: 'vue', development: false },
    });
    return code;
  }
}
