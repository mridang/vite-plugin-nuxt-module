import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { RUNTIME_OUT_DIR } from './defaults.js';
import { DeclarationEmit } from './declaration-emit.js';
import { exists } from './exists.js';
import { SpecifierRewriter } from './specifier-rewriter.js';
import type { GlobalAliases } from './declarations/global-aliases.js';
import type { RuntimeDeclarationsOptions } from './runtime-declarations.js';

const VUE_DECLARATION_SUFFIX_PATTERN = /\.vue\.d\.ts$/u;
const JS_OUTPUT_PATTERN = /\.([mc])?js$/u;

/**
 * Where the runtime's emitted declarations are written, and how they are finished: relative
 * specifiers with explicit extensions, `#app` as `nuxt/app`.
 */
export class RuntimeDeclarationFiles {
  /**
   * @param options - Where the runtime and its output are.
   * @param aliases - Writes a package's type that the program made global as the package's.
   */
  public constructor(
    private readonly options: Pick<
      RuntimeDeclarationsOptions,
      'runtimeDir' | 'outDir' | 'scope'
    >,
    private readonly aliases: GlobalAliases,
  ) {}

  /**
   * Writes one input's declaration: a runtime file's under `runtime/` (one written by hand next to
   * it ships as written), an outside source's next to its JS. A `.vue` file's is also written as
   * `X.d.vue.ts`, which newer TypeScript tooling looks for.
   *
   * @param input - The absolute input.
   * @param written - What the compiler emitted, by file.
   * @returns The files written, with their text.
   * @throws {Error} When nothing was emitted for it.
   */
  public async write(
    input: string,
    written: ReadonlyMap<string, string>,
  ): Promise<readonly (readonly [string, string])[]> {
    const o = this.options;
    const runtime = input.startsWith(o.runtimeDir + path.sep);
    const declarationFile = DeclarationEmit.fileOf(input);
    const handWritten = await exists(declarationFile);
    if (runtime && handWritten) {
      return [];
    }
    const relativePath = path.relative(o.runtimeDir, declarationFile);
    const emitted = written.get(declarationFile);
    const text = handWritten
      ? await readFile(declarationFile, 'utf8')
      : emitted && this.aliases.rewrite(emitted);
    if (text === undefined) {
      throw new Error(`nuxtModule: no declaration was emitted for ${input}`);
    }
    const out = path.join(o.outDir, o.scope.out ?? RUNTIME_OUT_DIR);
    const destination = runtime
      ? path.join(out, relativePath)
      : path.join(o.outDir, this.outsideDeclarationOf(input));
    await mkdir(path.dirname(destination), { recursive: true });
    const code = await DeclarationEmit.nuxtAppAliases(
      await new SpecifierRewriter(o.scope).declarationImports(
        text,
        runtime ? path.join(o.runtimeDir, relativePath) : input,
      ),
    );
    await writeFile(destination, code);
    if (relativePath.endsWith('.vue.d.ts')) {
      await writeFile(
        path.join(
          out,
          relativePath.replace(VUE_DECLARATION_SUFFIX_PATTERN, '.d.vue.ts'),
        ),
        code,
      );
    }
    return [[destination, code]];
  }

  /**
   * Where the declaration of an outside source is written, relative to the output directory:
   * next to its JS (`utils/headers.mjs` → `utils/headers.d.mts`).
   *
   * @param input - The absolute source.
   * @returns Its declaration's output path.
   * @throws {Error} When the runtime build does not write the source.
   */
  private outsideDeclarationOf(input: string): string {
    const { entries } = this.options.scope;
    const output = Object.hasOwn(entries, input) ? entries[input] : undefined;
    if (output === undefined) {
      throw new Error(
        `nuxtModule: ${input} is not written by the runtime build`,
      );
    }
    return output.replace(JS_OUTPUT_PATTERN, '.d.$1ts');
  }
}
