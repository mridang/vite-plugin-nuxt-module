import type { TypeCheck } from '../defaults.js';
import type { Matcher } from '../matchers.js';
import type { TypeCheckWarn } from './type-check-report.js';
import type { CompilerOverrides } from './type-checker.js';
import type { VueTools } from './vue.js';
import type { RolldownPlugin } from 'rolldown';

/** Options of the bundled declaration step. */
export interface BundledTypesOptions {
  readonly root: string;
  readonly entry: Readonly<Record<string, string>>;
  /** The entries that also get a CommonJS declaration (`.d.cts`), when `exts` has `.cjs`: default every entry. */
  readonly commonjsEntry?: Readonly<Record<string, string>>;
  /** The files the module ships from (its entries and runtime files): what the source check checks. */
  readonly sources: readonly string[];
  /** Vue's language tools, when the module ships `.vue` files. */
  readonly vue?: VueTools;
  readonly tsconfig: string;
  readonly external: readonly Matcher[];
  /** JS extensions the declarations sit next to: `.mjs` gives `.d.mts`, `.js` gives `.d.ts`. */
  readonly exts: readonly string[];
  readonly outDir: string;
  /** Resolve every declaration eagerly (needed when a plugin generates modules the declaration step must see). */
  readonly eager?: boolean;
  /** Same allow-list as the JS build: a declaration warning fails the build unless its code is listed. */
  readonly allowWarnings?: readonly string[];
  /** Extra rolldown plugins that run before the declaration step. */
  readonly plugins?: readonly RolldownPlugin[];
  /** Hand `tsconfig` to rolldown too, instead of letting it discover the nearest one next to each file. */
  readonly pinTsconfig?: boolean;
  /** Pattern for shared declaration chunks, per extension (default `[name]-[hash]<ext>`). */
  readonly chunkFileNames?: (
    extension: string,
  ) => string | ((chunk: { readonly isDynamicEntry?: boolean }) => string);
  /** Write a `.d.mts.map` (`.d.ts.map`, ...) next to each declaration file (default on). */
  readonly sourcemap?: boolean;
  /** Compiler options over the tsconfig's own (and over the consumer options every declaration step sets). */
  readonly compilerOptions?: CompilerOverrides;
  /** The source root, relative to `root` (default `src`). */
  readonly sourceRoot?: string;
  /** How the sources and the written declarations are type-checked (default `strict`). */
  readonly typeCheck?: TypeCheck;
  /** Where `typeCheck: "warn"` reports the type errors (default the console). */
  readonly warn?: TypeCheckWarn;
}
