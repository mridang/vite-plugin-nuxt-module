import path from 'node:path';

import { NUXT_BUILD_DIR } from '../defaults.js';
import type { TS } from '../tsconfig.js';
import type { Diagnostic, ParsedCommandLine } from 'typescript';

const DECLARATION_FILE_PATTERN = /\.d\.[cm]?ts$/u;

/** A module Nuxt generates for each app (`#build/components`), which no module build can resolve. */
const APP_TEMPLATE_PATTERN = /['"]#build\//u;

/** TypeScript's "subsequent property declarations must have the same type" diagnostic. */
const CONFLICTING_PROPERTY_CODE = 2717;

/** A declaration of `@nuxt/schema` itself, wherever it is installed. */
const NUXT_SCHEMA_PATTERN = /[\\/]node_modules[\\/]@nuxt[\\/]schema[\\/]/u;

/** TypeScript's "cannot find module" diagnostics. */
const UNRESOLVED_MODULE_CODES: ReadonlySet<number> = new Set([2307, 2792]);

/**
 * The types a consuming Nuxt app supplies to a module, which the module's type checks take as
 * given: the ambient declarations its tsconfig includes (its own shims, and the types
 * `nuxi prepare` generates into `.nuxt` for the app: `#app`, `#imports`, the augmentations Nuxt
 * writes, such as `vue-router`'s typed routes), the `#build/*` templates Nuxt generates per
 * app, which no module build can resolve, and everything else Nuxt generates into its build
 * directory (`.nuxt`): an error there, or a property the module declares that conflicts only with
 * the copy Nuxt generated from the module's own config (the schema and runtime config types) or
 * with `@nuxt/schema`'s own `ConfigSchema`, is the generated app's, not the module's.
 */
export class AppTypes {
  /**
   * The ambient declarations a tsconfig includes.
   *
   * @param project - The parsed tsconfig.
   * @returns The `.d.ts` files among its files.
   */
  public static ambient(project: ParsedCommandLine): readonly string[] {
    return project.fileNames.filter((file) =>
      DECLARATION_FILE_PATTERN.test(file),
    );
  }

  /**
   * Whether a diagnostic is a failed import of a `#build/*` template.
   *
   * @param ts - The compiler.
   * @param diagnostic - The diagnostic.
   * @returns Whether it is one.
   */
  public static isTemplateImport(ts: TS, diagnostic: Diagnostic): boolean {
    return (
      UNRESOLVED_MODULE_CODES.has(diagnostic.code) &&
      APP_TEMPLATE_PATTERN.test(
        ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'),
      )
    );
  }

  /**
   * Whether a diagnostic belongs to the generated app: it lies in Nuxt's build directory, or it
   * is a conflicting property declaration whose other declaration does or is `@nuxt/schema`'s
   * own (a module's `ConfigSchema` augmentation re-declares its config, which Nuxt types per app).
   *
   * @param diagnostic - The diagnostic.
   * @returns Whether it is the app's.
   */
  public static isGenerated(diagnostic: Diagnostic): boolean {
    if (diagnostic.file && AppTypes.isBuildFile(diagnostic.file.fileName)) {
      return true;
    }
    return (
      diagnostic.code === CONFLICTING_PROPERTY_CODE &&
      (diagnostic.relatedInformation ?? []).some(
        (related) =>
          related.file !== undefined &&
          (AppTypes.isBuildFile(related.file.fileName) ||
            NUXT_SCHEMA_PATTERN.test(related.file.fileName)),
      )
    );
  }

  /**
   * Whether a file lies in Nuxt's build directory.
   *
   * @param file - The file.
   * @returns Whether it does.
   */
  private static isBuildFile(file: string): boolean {
    return path.normalize(file).split(path.sep).includes(NUXT_BUILD_DIR);
  }
}
