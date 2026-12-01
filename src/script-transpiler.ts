import { readFile } from 'node:fs/promises';
import { transformWithOxc } from 'vite';

const SOURCE_MODULE_PATTERN = /\.(?:[cm]?tsx?|jsx)$/u;

/**
 * Transpiles the scripts the build writes file by file (the runtime and the sources it imports
 * from outside it) with Vite's Oxc transform: with the module's tsconfig, so what it sets
 * (`useDefineForClassFields`, JSX) applies, and JSX compiled for Vue.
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
    const { code } = await transformWithOxc(source, from, {
      target: 'esnext',
      sourcemap: false,
      tsconfig: this.tsconfig,
      jsx: { runtime: 'automatic', importSource: 'vue', development: false },
    });
    return code;
  }
}
