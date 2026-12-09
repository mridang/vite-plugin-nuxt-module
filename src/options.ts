import type { TypeCheck } from './defaults.js';
import type { EntryOption } from './entries.js';
import type { Matcher } from './matchers.js';

/** Options of {@link nuxtModule}. Every default is a named constant in `defaults.ts`. */
export interface NuxtModuleOptions {
  /** The module entry, relative to the project root, bundled to `<outDir>/module<extension>` (default `src/module.ts`). */
  readonly module?: string;

  /**
   * Further bundled entries next to the module (`{ server: "src/server.ts" }`, or a list named after
   * its files), like `@nuxt/module-builder`'s: each is bundled to `<outDir>/<name><extension>`
   * with its declarations. An entry may not lie in the runtime directory.
   */
  readonly entry?: EntryOption;

  /**
   * The runtime directory, relative to the project root, transpiled file by file into
   * `<outDir>/runtime` (never bundled: the consuming Nuxt app compiles it). Default `src/runtime`
   * when it exists; `false` for a module without one.
   */
  readonly runtimeDir?: string | false;
  /** Globs of runtime files (relative to the runtime directory) to skip, on top of tests and stories. */
  readonly runtimeExclude?: readonly string[];
  /**
   * The directory holding the sources, relative to the project root (default `src`): a source the
   * runtime imports from outside its directory is written at its path relative to it, and a
   * self-import of the package maps into it.
   */
  readonly sourceRoot?: string;
  /**
   * Further directories under `sourceRoot` built file by file like the runtime, each into
   * `<outDir>` at its path relative to the source root, with their declarations: what
   * `@nuxt/module-builder`'s extra `mkdist` entries build (`src/features` → `dist/features`).
   */
  readonly transpileDirs?: readonly string[];

  /**
   * Extension of the bundled module and entries (default `.mjs`, what `@nuxt/module-builder`
   * writes; `.js` in a `"type": "module"` package). Each is written as `<name><extension>`, which
   * `module.json`, `types.d.mts` and the runtime's imports of the entries name.
   */
  readonly extension?: '.mjs' | '.js';

  /**
   * The tsconfig the module is typed and transpiled with, relative to the project root (default
   * `tsconfig.lib.json`, else `tsconfig.json`, else the nearest one above). One extending
   * `.nuxt/tsconfig.json` needs `nuxi prepare` (or `prepare: true`) first.
   */
  readonly tsconfig?: string;
  /** Extra specifiers to keep external, on top of every declared dependency, the Nuxt packages and the Node built-ins. */
  readonly external?: readonly Matcher[];

  /**
   * Packages to inline into the bundled module on purpose: declared dependencies that should be
   * bundled, and the packages that would otherwise fail the build as implicitly bundled.
   */
  readonly bundle?: readonly Matcher[];
  /** Build target (default `node20`). */
  readonly target?: string;
  /** Whether to write source maps, for the JS and the declarations (default off, like `@nuxt/module-builder`). */
  readonly sourcemap?: boolean;

  /**
   * Declaration output. `false` skips every `.d.ts`. `compatible` also writes each bundled entry's `.d.mts` as `.d.ts`
   * (unbuild's `declaration: true`), for consumers on `node10` resolution or `typesVersions` maps that point at `.d.ts`.
   * `eager` type-checks the whole program up front instead of per entry (rolldown-plugin-dts `eager`), needed when
   * declarations reach types through module augmentation or re-exported namespaces.
   */
  readonly dts?:
    false | { readonly compatible?: boolean; readonly eager?: boolean };
  /** Extra fields merged into `module.json` (after what `getMeta()` returns). */
  readonly moduleMeta?: Readonly<Record<string, unknown>>;

  /**
   * Also write each bundled entry as CommonJS, `<name>.cjs` with its `<name>.d.cts`, next to the ES
   * build (default off). When the package's `exports` gives some entries a `require` target, only
   * those entries are written; when it gives none, every entry is, as `@nuxt/module-builder` writes
   * them with `rollup.emitCJS`.
   */
  readonly commonjs?: boolean;

  /**
   * Run `nuxi prepare` first: Nuxt loads the module and writes `.nuxt/` (its tsconfig, `#app`,
   * `#imports`, `#build/*` types), which the module's tsconfig extends. Each other directory whose
   * `.nuxt/tsconfig.json` the chain extends (a playground) is prepared first, without the module.
   * If the root `tsconfig.json` has `references`, the module uses the `@nuxt/module-builder` 2
   * layout, and the prepare writes what `nuxt-module-build prepare` 2 writes (the tsconfigs of the
   * parts, `.nuxt/nuxt.module.d.ts`, `.nuxt/module-builder`). Otherwise it prepares as version 1
   * does, with a stub in place of the built module.
   * Off by default, as in `nuxt-module-build build`: a module usually prepares in `dev:prepare`, and
   * a build whose tsconfig chain is missing `.nuxt/tsconfig.json` fails saying so.
   */
  readonly prepare?: boolean;
  /** Warning codes to tolerate (every other warning fails the build). */
  readonly allowWarnings?: readonly string[];

  /**
   * How the module is type-checked (default `strict`). `strict` fails the build on a type error in
   * the sources, in the written declarations, or on a runtime import TypeScript cannot resolve.
   * `warn` reports the same errors as warnings and builds on; `off` skips the checks. The
   * declarations are written in every mode. `@nuxt/module-builder` never type-checks: relax this
   * for a module whose declarations name types only the consuming app supplies.
   */
  readonly typeCheck?: TypeCheck;
}
