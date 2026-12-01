import { CONSUMER_COMPILER_OPTIONS } from './defaults.js';
import { SpecifierEdits } from './specifier-edits.js';
import type TS from 'typescript';

const SCRIPT_EXTENSION_PATTERN = /\.([mc])?[jt]sx?$/u;
const NUXT_APP_SPECIFIER_PATTERN = /^#app(\/|$)/u;

/** The compiler options that place files on disk, which an in-memory emit must not inherit. */
const PLACEMENT_OPTIONS: ReadonlySet<string> = new Set([
  'outDir',
  'declarationDir',
  'rootDir',
  'outFile',
  'composite',
  'incremental',
  'tsBuildInfoFile',
]);

/** How the runtime's declarations are emitted, named and finished, the way `mkdist` emits them. */
export class DeclarationEmit {
  /**
   * Where TypeScript writes a source file's declaration when it has no `outDir`: next to it.
   *
   * @param file - The source file.
   * @returns Its declaration file (`x.ts` → `x.d.ts`, `x.mts` → `x.d.mts`, `X.vue` → `X.vue.d.ts`).
   */
  public static fileOf(file: string): string {
    if (file.endsWith('.vue')) {
      return `${file}.d.ts`;
    }
    return file.replace(SCRIPT_EXTENSION_PATTERN, '.d.$1ts');
  }

  /**
   * `#app` / `#app/*` are aliases only a Nuxt build resolves: a shipped declaration naming them
   * breaks `tsc` for every consumer. `nuxt/app` re-exports them under a name any resolver finds
   * (what `nuxt-module-build` rewrites them to).
   *
   * @param code - A declaration.
   * @returns The declaration with `#app` imports written as `nuxt/app`.
   */
  public static async nuxtAppAliases(code: string): Promise<string> {
    return new SpecifierEdits(code, 'dts').rewrite((specifier) =>
      NUXT_APP_SPECIFIER_PATTERN.test(specifier) ? 'nuxt/app' : undefined,
    );
  }

  /**
   * The options of the declaration emit: the module's own tsconfig over `mkdist`'s defaults,
   * emitting declarations only, in memory (no `outDir` / `rootDir`, so runtime files may import
   * sources outside the runtime directory), and resolving dependencies through their published
   * types like a consumer.
   *
   * @param options - The tsconfig's compiler options.
   * @returns The emit's compiler options.
   */
  public static compilerOptions(
    options: TS.CompilerOptions,
  ): TS.CompilerOptions {
    const own: TS.CompilerOptions = Object.fromEntries(
      Object.entries(options).filter(([key]) => !PLACEMENT_OPTIONS.has(key)),
    );
    return {
      skipLibCheck: true,
      strictNullChecks: true,
      allowImportingTsExtensions: true,
      ...own,
      ...CONSUMER_COMPILER_OPTIONS,
      allowJs: true,
      allowNonTsExtensions: true,
      declaration: true,
      emitDeclarationOnly: true,
      noEmit: false,
      noEmitOnError: false,
      declarationMap: false,
      sourceMap: false,
      inlineSourceMap: false,
    };
  }
}
