import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { RolldownMagicString } from 'rolldown';
import { transformWithOxc } from 'vite';

import {
  NUXT_RUNTIME_DIR,
  PLUGIN_PREFIX,
  RUNTIME_OUT_DIR,
  TEST_FILE_GLOBS,
} from './defaults.js';
import { exists } from './exists.js';
import { matchesAnyGlob } from './glob.js';
import { compileSass } from './sass.js';
import { walk } from './walk.js';
import {
  emitRuntimeDeclarations,
  rewriteRuntimeTypeAliases,
} from './runtime-declarations.js';
import {
  applyEdits,
  DECLARATION_RE,
  isSassPartial,
  rewriteDeclarationImports,
  rewriteImports,
  runtimeOutName,
  SASS_RE,
  sourceFileOf,
  specifierEdits,
} from './specifiers.js';
import { optionalTsconfig } from './nuxt-tsconfig.js';
import { transformSfc } from './vue-sfc.js';
import type { SpecifierScope } from './specifiers.js';
import type { TypeCheck } from './defaults.js';
import type { TypeCheckWarn } from './declarations/check.js';
import type { Plugin } from 'vite';
import type { RolldownPlugin } from 'rolldown';

const RELATIVE_SPECIFIER_PATTERN = /^\.\.?\//u;
const RELATIVE_OR_ROOT_SPECIFIER_PATTERN = /^\.\.?(\/|$)/u;
const DECLARATION_FILE_PATTERN = /\.d\.[cm]?ts$/u;
const SOURCE_MODULE_PATTERN = /\.(?:[cm]?tsx?|jsx)$/u;

/**
 * The module's runtime directory (absolute): the one given, which must exist, else `src/runtime`
 * when the module has one; `undefined` for `runtimeDir: false`.
 */
export async function moduleRuntimeDir(
  root: string,
  runtimeDir: string | false | undefined,
): Promise<string | undefined> {
  if (runtimeDir === false) {
    return undefined;
  }
  const dir = path.resolve(root, runtimeDir ?? NUXT_RUNTIME_DIR);
  if (await exists(dir)) {
    return dir;
  }
  if (runtimeDir !== undefined) {
    throw new Error(`nuxtModule: runtime directory ${runtimeDir} not found`);
  }
  return undefined;
}

/** Runtime files never shipped: tests and stories (globs relative to the runtime directory). */
const RUNTIME_EXCLUDE: readonly string[] = [
  ...TEST_FILE_GLOBS,
  '**/*.stories.*',
];

/** A script the runtime transpiles (and declares). */
const SCRIPT_RE = /\.(?:[cm]?[jt]s|[jt]sx)$/u;

/** What the per-file runtime build needs to know. */
export interface RuntimeOptions {
  readonly root: string;
  /** Bundled entries by output name, files absolute. */
  readonly entry: Readonly<Record<string, string>>;
  readonly runtimeDir: string;
  /** Extra globs (relative to the runtime directory) of files to leave out. */
  readonly exclude: readonly string[];
  readonly extension: string;
  /** Emit the runtime's declarations (and require a tsconfig to type it with). */
  readonly dts: boolean;
  /** The module's tsconfig, as given (see {@link optionalTsconfig}). */
  readonly tsconfig: string | undefined;
  readonly outDir: string;
  /** How the runtime declarations' unresolved imports are reported (default `strict`). */
  readonly typeCheck?: TypeCheck;
  /** Where `typeCheck: "warn"` reports them. */
  readonly warn?: TypeCheckWarn;
}

/** The runtime files that ship, relative to the runtime directory. */
export async function runtimeFiles(
  runtimeDir: string,
  exclude: readonly string[],
): Promise<string[]> {
  const skipped = [...RUNTIME_EXCLUDE, ...exclude];
  const files = await walk(runtimeDir);
  return files.filter((file) => !matchesAnyGlob(file, skipped));
}

/** Bundled entry sources (module + extra entries) by absolute path, mapped to where they are written. */
function specifierScope(
  o: Pick<RuntimeOptions, 'runtimeDir' | 'entry' | 'extension'>,
): SpecifierScope {
  return {
    runtimeDir: o.runtimeDir,
    entries: Object.fromEntries(
      Object.entries(o.entry).map(([name, file]) => [
        file,
        `${name}${o.extension}`,
      ]),
    ),
  };
}

/**
 * Prefix of the specifier a bundled entry's import of a runtime file has until its chunk is
 * rendered (`nuxt-module-runtime:composables/x.js`): the runtime file's path in `<outDir>/runtime`.
 */
const RUNTIME_SPECIFIER = 'nuxt-module-runtime:';

/** The stand-in specifier of runtime source `file` (see {@link RUNTIME_SPECIFIER}). */
function runtimeSpecifier(runtimeDir: string, file: string): string {
  return `${RUNTIME_SPECIFIER}${runtimeOutName(path.relative(runtimeDir, file)).split(path.sep).join('/')}`;
}

/** The runtime source file a relative specifier written in `importer` names, if it lies in `runtimeDir`. */
async function runtimeSource(
  runtimeDir: string,
  id: string,
  importer: string,
): Promise<string | undefined> {
  if (!RELATIVE_SPECIFIER_PATTERN.test(id)) {
    return undefined;
  }
  const target = path.resolve(path.dirname(importer), id);
  if (!target.startsWith(runtimeDir + path.sep)) {
    return undefined;
  }
  return sourceFileOf(target);
}

/**
 * `code`, a chunk written to `fileName` (relative to the output directory), with every stand-in
 * specifier made the path of its runtime file relative to the chunk (`./runtime/x.js` from
 * `index.mjs`, `../runtime/x.js` from `utils/headers.mjs` or `shared/x.mjs`), edited with a map.
 */
export async function renderRuntimeSpecifiers(
  code: string,
  fileName: string,
): Promise<{ code: string; map: string } | null> {
  if (!code.includes(RUNTIME_SPECIFIER)) {
    return null;
  }
  const lang = DECLARATION_RE.test(fileName) ? 'dts' : 'js';
  const edits = await specifierEdits(
    code,
    lang,
    (specifier): string | undefined => {
      if (!specifier.startsWith(RUNTIME_SPECIFIER)) {
        return undefined;
      }
      const file = specifier.slice(RUNTIME_SPECIFIER.length);
      const specifierPath = path.posix.relative(
        path.posix.dirname(fileName),
        path.posix.join(RUNTIME_OUT_DIR, file),
      );
      return specifierPath.startsWith('.')
        ? specifierPath
        : `./${specifierPath}`;
    },
  );
  const s = new RolldownMagicString(code);
  // eslint-disable-next-line functional/no-loop-statements -- each edit is applied to the magic string for its side effect
  for (const edit of edits) {
    s.overwrite(edit.start, edit.end, edit.text);
  }
  return { code: s.toString(), map: s.generateMap({ hires: true }).toString() };
}

/**
 * Bundled-entry imports of runtime files (`./runtime/plugin`) stay imports of the file built per
 * file, in the module's JS and in its declarations. Rolldown writes a relative external relative to
 * the common directory of the entries, not to the chunk that imports it (`../dist/runtime/x.js`
 * from `dist/index.mjs`, or a path through the build machine's root for another `outDir`), and an
 * inferred `import("./runtime/x")` type keeps the specifier written for the source file. No option
 * renders an external per chunk, so the import is a stand-in (see {@link RUNTIME_SPECIFIER}) until
 * each chunk is rendered, then the path relative to that chunk.
 */
function runtimeImports(runtimeDir: string) {
  return {
    async resolveId(id: string, importer?: string) {
      if (id.startsWith(RUNTIME_SPECIFIER)) {
        return { id, external: true };
      }
      const file = importer && (await runtimeSource(runtimeDir, id, importer));
      return file
        ? { id: runtimeSpecifier(runtimeDir, file), external: true }
        : null;
    },
    renderChunk: renderRuntimeImports,
  };
}

/** Renders the stand-in specifiers of a chunk. After every other plugin's: the declaration bundler puts the import types back when it renders. */
const renderRuntimeImports = {
  order: 'post' as const,
  handler: async (code: string, chunk: { readonly fileName: string }) =>
    renderRuntimeSpecifiers(code, chunk.fileName),
};

/**
 * The module bundle's imports of runtime files (see {@link runtimeImports}). `runtimeDir` is read
 * when a module is resolved: the build's options are known only once Vite has resolved its config.
 */
export function nuxtRuntimeExternals(
  runtimeDir: () => string | undefined,
): Plugin {
  return {
    name: `${PLUGIN_PREFIX}:runtime-externals`,
    apply: 'build',
    enforce: 'pre',
    async resolveId(id, importer, opts) {
      const dir = runtimeDir();
      if (!dir) {
        return null;
      }
      if (id.startsWith(RUNTIME_SPECIFIER)) {
        return { id, external: true };
      }
      if (
        !importer ||
        (!RELATIVE_SPECIFIER_PATTERN.test(id) && !id.startsWith(dir))
      ) {
        return null;
      }
      // eslint-disable-next-line unicorn/no-this-outside-of-class -- a rollup plugin hook receives its plugin context as this
      const resolved = await this.resolve(id, importer, {
        ...opts,
        skipSelf: true,
      });
      if (
        !resolved ||
        resolved.external ||
        !resolved.id.startsWith(dir + path.sep)
      ) {
        return null;
      }
      return { id: runtimeSpecifier(dir, resolved.id), external: true };
    },
    renderChunk: renderRuntimeImports,
  };
}

/**
 * `code`, a declaration TypeScript wrote for `importer`, with each inferred `import("./runtime/x")`
 * type that names a runtime file made the stand-in specifier: the declaration bundler keeps the
 * specifier of an external import type as written, relative to the source file.
 */
export async function runtimeImportTypes(
  code: string,
  importer: string,
  runtimeDir: string,
): Promise<string> {
  return applyEdits(
    code,
    await specifierEdits(code, 'dts', async (specifier) => {
      const file = await runtimeSource(runtimeDir, specifier, importer);
      return file ? runtimeSpecifier(runtimeDir, file) : undefined;
    }),
  );
}

/**
 * The declaration bundle leaves runtime files alone too: types import the runtime file's own
 * declaration (`./runtime/x.js`), built per file, whether the source wrote `./runtime/x` or
 * `./runtime/x.js`, and whether the import is written or inferred (never a copy of its types).
 */
export function declarationRuntimeExternals(
  runtimeDir: string,
): RolldownPlugin & Pick<ReturnType<typeof runtimeImports>, 'resolveId'> {
  const imports = runtimeImports(runtimeDir);
  return {
    name: `${PLUGIN_PREFIX}:dts-runtime-externals`,
    async resolveId(id: string, importer?: string) {
      // Like rollup-plugin-dts' default: types of any package (declared or not) are imported, never inlined.
      const isBare =
        !RELATIVE_OR_ROOT_SPECIFIER_PATTERN.test(id) &&
        !id.startsWith('/') &&
        !id.startsWith('\0');
      if (importer && isBare && !id.startsWith(RUNTIME_SPECIFIER)) {
        return { id, external: true };
      }
      return imports.resolveId(id, importer);
    },
    transform: {
      order: 'pre',
      async handler(code: string, id: string) {
        if (!DECLARATION_FILE_PATTERN.test(id) || !code.includes('import(')) {
          return null;
        }
        // The declaration of `src/x.ts` is the module `src/x.d.ts`: its import types are relative to it.
        const next = await runtimeImportTypes(code, id, runtimeDir);
        return next === code ? null : { code: next };
      },
    },
    renderChunk: imports.renderChunk,
  };
}

/**
 * Writes `runtimeDir` file by file into `outDir/runtime`, like `mkdist` (what `nuxt-module-build`
 * runs for it): scripts transpiled (never bundled: the consuming Nuxt app compiles them) with their
 * imports given explicit extensions, `.vue` files with their TypeScript stripped and their Sass
 * compiled, Sass stylesheets compiled to CSS (partials, only ever imported, skipped), hand-written
 * declarations shipped with their imports rewritten, everything else copied; then, with `dts`, the
 * runtime's declarations.
 */
export async function buildRuntime(o: RuntimeOptions): Promise<void> {
  const out = path.join(o.outDir, RUNTIME_OUT_DIR);
  const shipped = await runtimeFiles(o.runtimeDir, o.exclude);
  const files = shipped.filter((f) => !isSassPartial(f));
  const scope = specifierScope(o);
  await rm(out, { recursive: true, force: true });
  // The module's own tsconfig (its chain checked), so oxc honours what it sets: `useDefineForClassFields`, JSX.
  const tsconfig = await optionalTsconfig(o.root, o.tsconfig, o.dts);
  // eslint-disable-next-line functional/no-loop-statements -- the files are written one after another, in order
  for (const relativeFile of files) {
    const from = path.join(o.runtimeDir, relativeFile);
    const destination = path.join(out, runtimeOutName(relativeFile));
    await mkdir(path.dirname(destination), { recursive: true });
    if (DECLARATION_RE.test(relativeFile)) {
      await writeFile(
        destination,
        await rewriteRuntimeTypeAliases(
          await rewriteDeclarationImports(
            await readFile(from, 'utf8'),
            from,
            scope,
          ),
        ),
      );
    } else if (SCRIPT_RE.test(relativeFile)) {
      const source = await readFile(from, 'utf8');
      const { code } = SOURCE_MODULE_PATTERN.test(relativeFile)
        ? await transformWithOxc(source, from, {
            target: 'esnext',
            sourcemap: false,
            tsconfig,
            jsx: {
              runtime: 'automatic',
              importSource: 'vue',
              development: false,
            },
          })
        : { code: source };
      await writeFile(destination, await rewriteImports(code, from, scope));
    } else if (SASS_RE.test(relativeFile)) {
      await writeFile(destination, await compileSass(o.root, from, false));
    } else if (relativeFile.endsWith('.vue')) {
      await writeFile(
        destination,
        await transformSfc(o.root, from, relativeFile),
      );
    } else {
      await writeFile(destination, await readFile(from));
    }
  }
  const scripts = files
    .filter((f) => !DECLARATION_RE.test(f) && SCRIPT_RE.test(f))
    .map((f) => path.join(o.runtimeDir, f));
  if (o.dts) {
    await emitRuntimeDeclarations(
      { ...o, scope },
      scripts,
      files
        .filter((f) => f.endsWith('.vue'))
        .map((f) => path.join(o.runtimeDir, f)),
    );
  }
}
