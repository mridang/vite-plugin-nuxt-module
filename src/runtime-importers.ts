import { readFile } from 'node:fs/promises';

import { SfcCompilerLoader } from './sfc-compiler.js';
import type { ScriptTranspiler } from './script-transpiler.js';
import type { ScriptBlock } from './sfc-compiler.js';

/** A script the runtime transpiles (and declares). */
export const SCRIPT_RE = /\.(?:[cm]?[jt]s|[jt]sx)$/u;

/** The `lang` of a component's script block that is TypeScript or JSX, by the extension it is read with. */
const BLOCK_EXTENSIONS: ReadonlyMap<string, string> = new Map([
  ['ts', '.ts'],
  ['tsx', '.tsx'],
  ['jsx', '.jsx'],
]);

/** The JavaScript a runtime file loads its imports from, as it is written to the output. */
export interface Importer {
  readonly file: string;
  readonly code: string;
}

/**
 * What runtime files import at runtime: a script's code and a `.vue` file's `<script>` and
 * `<script setup>` blocks, each transpiled the way it is shipped, so an import that only names
 * types (dropped from the output) is not one. Other files import nothing.
 */
export class RuntimeImporters {
  /**
   * @param root - The module's directory.
   * @param transpiler - Transpiles the scripts as the runtime build does.
   */
  public constructor(
    private readonly root: string,
    private readonly transpiler: ScriptTranspiler,
  ) {}

  /**
   * The JavaScript each of `files` imports from.
   *
   * @param files - Absolute runtime files.
   * @returns One importer per script and per script block of a component.
   * @throws {Error} When a component cannot be parsed.
   */
  public async read(files: readonly string[]): Promise<readonly Importer[]> {
    const sfc = files.some((file) => file.endsWith('.vue'))
      ? await new SfcCompilerLoader(this.root).load()
      : undefined;
    const read = await Promise.all(
      files.map(async (file): Promise<readonly Importer[]> => {
        if (SCRIPT_RE.test(file)) {
          return [{ file, code: await this.transpiler.transpile(file) }];
        }
        if (!sfc || !file.endsWith('.vue')) {
          return [];
        }
        const { descriptor } = sfc.parse(await readFile(file, 'utf8'), {
          filename: file,
        });
        const blocks = [descriptor.script, descriptor.scriptSetup].filter(
          (block): block is ScriptBlock => block !== null,
        );
        return Promise.all(
          blocks.map(async (block) => ({
            file,
            code: await this.block(file, block),
          })),
        );
      }),
    );
    return read.flat();
  }

  /**
   * A component's script block as JavaScript, keeping the imports its template may use.
   *
   * @param file - The component.
   * @param block - The block.
   * @returns Its JavaScript.
   */
  private async block(file: string, block: ScriptBlock): Promise<string> {
    const extension = BLOCK_EXTENSIONS.get(block.lang ?? '');
    return extension
      ? this.transpiler.code(block.content, `${file}${extension}`, true)
      : block.content;
  }
}
