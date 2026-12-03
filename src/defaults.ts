/**
 * The conventions every option falls back to. A module that follows them names none of them; one
 * that does not overrides the matching option of `nuxtModule()`.
 */

/**
 * Directory holding a package's sources: a source the runtime imports from outside its directory
 * is written at its path relative to it, and a self-import maps into it.
 */
export const SOURCE_ROOT = 'src';

/** Directory the build writes to, relative to the package root (Vite's `build.outDir` wins). */
export const OUT_DIR = 'dist';

/** The tsconfig a module is typed and transpiled with, when it has one. */
export const LIB_TSCONFIG = 'tsconfig.lib.json';

/** The project tsconfig, used where a package has no library-specific one. */
export const PROJECT_TSCONFIG = 'tsconfig.json';

/**
 * Target of the bundled module. A module's code runs inside `nuxt dev` / `nuxt build`, which need
 * Node 20 or newer.
 */
export const NODE_TARGET = 'node20';

/**
 * Compiler options every declaration step overrides: dependencies resolve the way a consumer
 * resolves them, through their published types. A custom condition (a workspace's source
 * condition) would pull a dependency's sources into the program, outside `rootDir`.
 */
export const CONSUMER_COMPILER_OPTIONS = {
  customConditions: [] as string[],
};

/** Runtime files that are tests, relative to the runtime directory: never shipped. */
export const TEST_FILE_GLOBS: readonly string[] = [
  '**/*.spec.*',
  '**/*.test.*',
  '**/__tests__/**',
];

/** Prefix of every Vite plugin this package adds, so they are recognisable in Vite's logs. */
export const PLUGIN_PREFIX = 'nuxt-module';

/** The module entry, relative to the package root, bundled to `<outDir>/module<extension>`. */
export const NUXT_MODULE_ENTRY = `${SOURCE_ROOT}/module.ts`;

/** The runtime directory, relative to the package root, transpiled file by file into `<outDir>/runtime`. */
export const NUXT_RUNTIME_DIR = `${SOURCE_ROOT}/runtime`;

/** Extension of the bundled module and its entries: what `@nuxt/module-builder` writes. */
export const NUXT_EXTENSION = '.mjs';

/** The extensions the bundled entries may have: ESM that Node imports (`module.json` is read from it). */
export const NUXT_EXTENSIONS: readonly string[] = ['.mjs', '.js'];

/** Whether the build writes source maps (JS and declarations) when `sourcemap` is not given: `@nuxt/module-builder`'s default. */
export const NUXT_SOURCEMAP = false;

/**
 * Whether the bundled entries are also written as CommonJS (`module.cjs`, `module.d.cts`) when
 * `commonjs` is not given: `@nuxt/module-builder`'s default, which writes them only when its
 * build config sets `rollup.emitCJS`.
 */
export const NUXT_COMMONJS = false;

/** Extension of the CommonJS copy of each bundled entry. */
export const COMMONJS_EXTENSION = '.cjs';

/** The matchers a Nuxt module's own bundle never inlines: Nuxt provides (or compiles) these in the app. */
export const NUXT_EXTERNALS: readonly (string | RegExp)[] = [
  /^#/u,
  /^@nuxt\//u,
  /^nuxt(-nightly|-edge|3)?($|\/)/u,
  /^h3($|\/)/u,
  /^nitropack($|\/)/u,
  /^nitro($|\/)/u,
  /^vue($|\/)/u,
  /^vue-demi($|\/)/u,
];

/**
 * How the build type-checks the module (`typeCheck`): `strict` fails it on a type error in the
 * sources or in the written declarations, `warn` reports them and builds on, `off` checks nothing.
 */
export type TypeCheck = 'strict' | 'warn' | 'off';

/** The type-check modes, in order of strictness. */
export const TYPE_CHECK_MODES: readonly TypeCheck[] = ['strict', 'warn', 'off'];

/**
 * How the module is type-checked when `typeCheck` is not given: strictly, unlike
 * `@nuxt/module-builder`, which never type-checks.
 */
export const NUXT_TYPE_CHECK: TypeCheck = 'strict';

/** The `module.json` file name `@nuxt/module-builder` writes next to the module. */
export const MODULE_JSON = 'module.json';

/** The name of the types entry `@nuxt/module-builder` writes next to the module (`types.d.mts`). */
export const TYPES_ENTRY = 'types';

/** Directory the per-file runtime is written to, inside `outDir`. */
export const RUNTIME_OUT_DIR = 'runtime';

/** The directory `nuxi prepare` writes a module's generated types and tsconfig into. */
export const NUXT_BUILD_DIR = '.nuxt';

/** TypeScript's "cannot find module" diagnostics: an import a declaration would lose to `any`. */
export const UNRESOLVED_MODULE_CODES: ReadonlySet<number> = new Set([
  2307, 2792,
]);

/** The warning code of a package bundled into the module without being one of its dependencies. */
export const IMPLICIT_DEPENDENCY = 'NUXT_IMPLICIT_DEPENDENCY';
