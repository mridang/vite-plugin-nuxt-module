import path from 'node:path';
import { RolldownMagicString } from 'rolldown';

import { RUNTIME_OUT_DIR } from './defaults.js';
import { DECLARATION_RE, SourceFile } from './source-files.js';
import { SpecifierEdits } from './specifier-edits.js';

const RELATIVE_SPECIFIER_PATTERN = /^\.\.?\//u;

/**
 * Prefix of the specifier a bundled entry's import of a runtime file has until its chunk is
 * rendered (`nuxt-module-runtime:composables/x.js`): the runtime file's path in `<outDir>/runtime`.
 */
export const RUNTIME_SPECIFIER = 'nuxt-module-runtime:';

/** A rendered chunk and its source map. */
export interface RenderedChunk {
  readonly code: string;
  readonly map: string;
}

/**
 * The stand-in specifiers of bundled entries' imports of runtime files. Rolldown writes a relative
 * external relative to the entries' common directory, not to the chunk that imports it, so an
 * import of a runtime file is a stand-in until each chunk is rendered, then the path from that
 * chunk to the runtime file's output.
 */
export class RuntimeSpecifiers {
  /**
   * @param runtimeDir - The absolute runtime directory.
   */
  public constructor(private readonly runtimeDir: string) {}

  /**
   * `code`, a chunk written to `fileName` (relative to the output directory), with every stand-in
   * made the path of its runtime file relative to the chunk (`./runtime/x.js` from `index.mjs`,
   * `../runtime/x.js` from `shared/x.mjs`), edited with a source map.
   *
   * @param code - The chunk's code.
   * @param fileName - Where the chunk is written.
   * @returns The rendered chunk, or `null` when it has no stand-ins.
   */
  public static async render(
    code: string,
    fileName: string,
  ): Promise<RenderedChunk | null> {
    if (!code.includes(RUNTIME_SPECIFIER)) {
      return null;
    }
    const lang = DECLARATION_RE.test(fileName) ? 'dts' : 'js';
    const edits = await new SpecifierEdits(code, lang).edits((specifier) => {
      if (!specifier.startsWith(RUNTIME_SPECIFIER)) {
        return specifier;
      }
      const target = path.posix.relative(
        path.posix.dirname(fileName),
        path.posix.join(
          RUNTIME_OUT_DIR,
          specifier.slice(RUNTIME_SPECIFIER.length),
        ),
      );
      return target.startsWith('.') ? target : `./${target}`;
    });
    const magic = edits.reduce(
      (edited, edit) => edited.overwrite(edit.start, edit.end, edit.text),
      new RolldownMagicString(code),
    );
    return {
      code: magic.toString(),
      map: magic.generateMap({ hires: true }).toString(),
    };
  }

  /**
   * The stand-in specifier of a runtime source file.
   *
   * @param file - The absolute runtime file.
   * @returns Its stand-in.
   */
  public of(file: string): string {
    const outName = new SourceFile(path.relative(this.runtimeDir, file))
      .outName;
    return `${RUNTIME_SPECIFIER}${outName.split(path.sep).join('/')}`;
  }

  /**
   * The runtime source file a relative specifier written in `importer` names.
   *
   * @param id - The specifier.
   * @param importer - The file it is written in.
   * @returns The source file, when the specifier is relative and names one in the runtime directory.
   */
  public async source(
    id: string,
    importer: string,
  ): Promise<string | undefined> {
    if (!RELATIVE_SPECIFIER_PATTERN.test(id)) {
      return undefined;
    }
    const target = path.resolve(path.dirname(importer), id);
    if (!target.startsWith(this.runtimeDir + path.sep)) {
      return undefined;
    }
    return new SourceFile(target).source();
  }

  /**
   * `code`, a declaration TypeScript wrote for `importer`, with each inferred
   * `import("./runtime/x")` type that names a runtime file made its stand-in: the declaration
   * bundler keeps the specifier of an external import type as written, relative to the source.
   *
   * @param code - The declaration.
   * @param importer - The source file it declares.
   * @returns The declaration with stand-ins.
   */
  public async importTypes(code: string, importer: string): Promise<string> {
    return new SpecifierEdits(code, 'dts').rewrite(async (specifier) => {
      const file = await this.source(specifier, importer);
      return file ? this.of(file) : undefined;
    });
  }
}
