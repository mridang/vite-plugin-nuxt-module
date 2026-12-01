import { readFile } from 'node:fs/promises';

import { PackageResolver } from './resolve.js';
import type { ParserLang } from './specifier-edits.js';

const SOURCE_MODULE_PATTERN = /\.(?:[cm]?tsx?|jsx)$/u;

/** A script the runtime transpiles (and declares). */
export const SCRIPT_RE = /\.(?:[cm]?[jt]s|[jt]sx)$/u;

/** The language a script is parsed as. */
export type ScriptLang = Exclude<ParserLang, 'dts'>;

/** Code of a runtime file that may import other sources, and the language it is parsed as. */
export interface Importer {
  readonly file: string;
  readonly code: string;
  readonly lang: ScriptLang;
}

/** The part of `vue/compiler-sfc` that reads a component's script blocks. */
interface SfcCompiler {
  parse: (
    source: string,
    options: { filename: string },
  ) => {
    descriptor: {
      script: { content: string; lang?: string } | null;
      scriptSetup: { content: string; lang?: string } | null;
    };
  };
}

/** The `lang` of a component's script block that is not plain JavaScript. */
const BLOCK_LANGS: readonly ScriptLang[] = ['ts', 'tsx', 'jsx'];

/**
 * What runtime files import from: a script's code, and a `.vue` file's `<script>` and
 * `<script setup>` blocks, read with the module's own `vue/compiler-sfc`. Other files import
 * nothing.
 */
export class RuntimeImporters {
  /**
   * @param root - The module's directory.
   */
  public constructor(private readonly root: string) {}

  /**
   * The parser language of a script, by its extension.
   *
   * @param file - The script.
   * @returns Its language.
   */
  public static langOf(file: string): ScriptLang {
    if (file.endsWith('.tsx')) {
      return 'tsx';
    }
    if (file.endsWith('.jsx')) {
      return 'jsx';
    }
    return SOURCE_MODULE_PATTERN.test(file) ? 'ts' : 'js';
  }

  /**
   * The code each of `files` imports from.
   *
   * @param files - Absolute runtime files.
   * @returns One importer per script and per script block of a component.
   * @throws {Error} When a component cannot be parsed.
   */
  public async read(files: readonly string[]): Promise<readonly Importer[]> {
    const sfc = files.some((file) => file.endsWith('.vue'))
      ? await new PackageResolver(this.root).import<SfcCompiler>(
          'vue/compiler-sfc',
        )
      : undefined;
    const read = await Promise.all(
      files.map(async (file): Promise<readonly Importer[]> => {
        if (SCRIPT_RE.test(file)) {
          return [
            {
              file,
              code: await readFile(file, 'utf8'),
              lang: RuntimeImporters.langOf(file),
            },
          ];
        }
        if (!sfc || !file.endsWith('.vue')) {
          return [];
        }
        const { descriptor } = sfc.parse(await readFile(file, 'utf8'), {
          filename: file,
        });
        return [descriptor.script, descriptor.scriptSetup].flatMap((block) =>
          block
            ? [
                {
                  file,
                  code: block.content,
                  lang:
                    BLOCK_LANGS.find((known) => known === block.lang) ?? 'js',
                },
              ]
            : [],
        );
      }),
    );
    return read.flat();
  }
}
