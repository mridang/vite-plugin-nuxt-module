import path from 'node:path';

import {
  NUXT_EXTENSION,
  NUXT_EXTENSIONS,
  NUXT_EXTERNALS,
  NUXT_COMMONJS,
  NUXT_MODULE_ENTRY,
  NUXT_SOURCEMAP,
  NUXT_TYPE_CHECK,
  OUT_DIR,
  SOURCE_ROOT,
  TYPE_CHECK_MODES,
} from './defaults.js';
import { ChunkNames } from './chunk-names.js';
import { CommonjsEntries } from './commonjs-entries.js';
import { EntryMap } from './entries.js';
import { exists } from './exists.js';
import { ModuleExternals } from './externals.js';
import { PackageManifest } from './package-json.js';
import { posixPath } from './posix-path.js';
import { RuntimeDirectory } from './runtime-directory.js';
import { TranspiledDirectories } from './transpiled-directories.js';
import type { TranspiledDirectory } from './transpiled-directories.js';
import type { TypeCheck } from './defaults.js';
import type { Matcher } from './matchers.js';
import type { NuxtModuleOptions } from './options.js';
import type { UserConfig } from 'vite';

/**
 * Warnings the CommonJS build raises by design: it exports the way `@nuxt/module-builder`'s does
 * (`exports: "auto"`), so a module mixing a default export with named ones has all of them on
 * `exports`, which Rolldown reports as `MIXED_EXPORTS`.
 */
const COMMONJS_WARNINGS: readonly string[] = ['MIXED_EXPORTS'];

/** Everything the build and its steps need, derived from {@link NuxtModuleOptions} and the Vite config. */
export interface ResolvedOptions {
  /** The project root (Vite's `root`). */
  readonly root: string;
  readonly sourceRoot: string;
  /** Bundled entries by output name (the module is `module`), files absolute. */
  readonly entry: Readonly<Record<string, string>>;
  readonly runtimeDir?: string;
  readonly runtimeExclude: readonly string[];
  /** The `transpileDirs`, resolved, each built file by file into its output directory. */
  readonly transpiledDirectories: readonly TranspiledDirectory[];
  /** Matchers of the specifiers the module bundle leaves alone. */
  readonly external: readonly Matcher[];
  readonly bundle: readonly Matcher[];
  readonly extension: string;
  readonly target?: string;
  /** The tsconfig as given (see {@link NuxtModuleOptions.tsconfig}). */
  readonly tsconfig: string | undefined;
  readonly dts: boolean;
  readonly compatible: boolean;
  readonly eager: boolean;
  readonly moduleMeta?: Readonly<Record<string, unknown>>;
  readonly commonjs: boolean;
  /** The bundled entries written as CommonJS: those the package's `exports` gives a `require` target (none unless `commonjs`). */
  readonly commonjsEntries: readonly string[];
  /** How the chunks the bundles split off the entries are named. */
  readonly chunks: ChunkNames;
  readonly prepare: boolean;
  readonly sourcemap: boolean;
  readonly allowWarnings: readonly string[];
  readonly typeCheck: TypeCheck;
}

/**
 * Validates `nuxtModule()`'s options and fills in every default for a project, failing on an
 * option the build could not honour, naming it, before anything is built.
 */
export class OptionsResolver {
  /**
   * @param options - The options given.
   * @param root - The project root.
   * @param userConfig - The project's Vite config.
   */
  public constructor(
    private readonly options: NuxtModuleOptions,
    private readonly root: string,
    private readonly userConfig: Pick<UserConfig, 'build'> = {},
  ) {}

  /**
   * The resolved options.
   *
   * @returns Every option, with its default where it was not given.
   * @throws {Error} When an option cannot be honoured.
   */
  public async resolve(): Promise<ResolvedOptions> {
    const { options, root, userConfig } = this;
    const userBuild = userConfig.build;
    const manifest = await PackageManifest.read(root);
    const extension = await this.extension(manifest);
    const moduleFile = options.module ?? NUXT_MODULE_ENTRY;
    if (!(await exists(path.resolve(root, moduleFile)))) {
      throw new Error(
        `nuxtModule: no module to build: ${moduleFile} does not exist; set \`module\``,
      );
    }
    const runtimeDir = await RuntimeDirectory.locate(root, options.runtimeDir);
    const entries = new EntryMap({ module: moduleFile });
    const entry = (
      options.entry === undefined
        ? entries
        : entries.with(EntryMap.fromOption(options.entry))
    ).resolved(root);
    const inRuntime = Object.values(entry).filter(
      (file) =>
        runtimeDir &&
        file.startsWith(`${runtimeDir.split(path.sep).join('/')}/`),
    );
    if (inRuntime.length > 0) {
      throw new Error(
        `nuxtModule: ${inRuntime.map((file) => path.relative(root, file)).join(', ')} lie in the runtime directory, which is built file by file; remove them from \`entry\``,
      );
    }
    const typeCheck = options.typeCheck ?? NUXT_TYPE_CHECK;
    if (!TYPE_CHECK_MODES.includes(typeCheck)) {
      throw new Error(
        `nuxtModule: typeCheck ${typeCheck} is not one of ${TYPE_CHECK_MODES.join(', ')}`,
      );
    }
    const commonjs = options.commonjs ?? NUXT_COMMONJS;
    const outDir = posixPath(
      path.relative(root, path.resolve(root, userBuild?.outDir ?? OUT_DIR)),
    );
    const dts = options.dts === false ? undefined : (options.dts ?? {});
    const transpiledDirectories = await TranspiledDirectories.resolve(
      root,
      path.resolve(root, options.sourceRoot ?? SOURCE_ROOT),
      runtimeDir,
      options.transpileDirs ?? [],
    );
    return {
      root,
      sourceRoot: options.sourceRoot ?? SOURCE_ROOT,
      entry,
      runtimeDir,
      runtimeExclude: options.runtimeExclude ?? [],
      transpiledDirectories,
      external: [
        ...NUXT_EXTERNALS,
        ...(await ModuleExternals.of(root, options)),
      ],
      bundle: options.bundle ?? [],
      extension,
      target: options.target,
      tsconfig: options.tsconfig,
      dts: dts !== undefined,
      compatible: dts?.compatible === true,
      eager: dts?.eager === true,
      moduleMeta: options.moduleMeta,
      commonjs,
      commonjsEntries: commonjs
        ? new CommonjsEntries(manifest.exports, outDir).of(Object.keys(entry))
        : [],
      chunks: ChunkNames.forPackage(manifest.name),
      prepare: options.prepare === true,
      sourcemap:
        options.sourcemap ?? Boolean(userBuild?.sourcemap ?? NUXT_SOURCEMAP),
      allowWarnings: [
        ...(options.allowWarnings ?? []),
        ...(options.commonjs ? COMMONJS_WARNINGS : []),
      ],
      typeCheck,
    };
  }

  /**
   * The bundled entries' extension. Node loads `.js` as ESM only in a module package; elsewhere
   * `module.json`'s import of the module would fail.
   *
   * @param manifest - The package's manifest.
   * @returns The extension.
   * @throws {Error} When it is not one this package writes, or `.js` outside a module package.
   */
  private async extension(manifest: PackageManifest): Promise<string> {
    const extension = this.options.extension ?? NUXT_EXTENSION;
    if (!NUXT_EXTENSIONS.includes(extension)) {
      throw new Error(
        `nuxtModule: extension ${extension} is not one of ${NUXT_EXTENSIONS.join(', ')}`,
      );
    }
    if (extension === '.js' && !manifest.isModule) {
      throw new Error(
        'nuxtModule: extension .js writes ESM, which Node loads as CommonJS outside a "type": "module" package; use .mjs',
      );
    }
    return extension;
  }
}
