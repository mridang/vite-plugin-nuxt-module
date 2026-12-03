import { createRequire } from 'node:module';
import path from 'node:path';

import { PackageResolver } from '../resolve.js';
import type { TS } from '../tsconfig.js';
import type {
  CompilerOptions,
  CreateProgramOptions,
  ParseConfigHost,
} from 'typescript';

/** A Volar language plugin, as `@vue/language-core` builds it and `@volar/typescript` consumes it. */
type VueLanguagePlugin = Readonly<Record<string, unknown>>;

/** The part of `@vue/language-core` (a `vue-tsc` dependency) a Vue program needs. */
interface VueLanguageCore {
  createParsedCommandLine(
    ts: TS,
    host: ParseConfigHost,
    file: string,
  ): { readonly vueOptions: unknown };
  createVueLanguagePlugin(
    ts: TS,
    options: CompilerOptions,
    vueOptions: unknown,
    asFileName: (id: string) => string,
  ): VueLanguagePlugin;
}

/** The part of `@volar/typescript` (a `vue-tsc` dependency) a Vue program needs. */
interface VolarTypescript {
  proxyCreateProgram(
    ts: TS,
    original: TS['createProgram'],
    create: (ts: TS, options: CreateProgramOptions) => VueLanguagePlugin[],
  ): TS['createProgram'];
}

/**
 * Vue's language tools, from one `vue-tsc`: its TypeScript and a `createProgram` that reads `.vue`
 * files, as `vue-tsc` (and `mkdist`) do. The runtime's declarations and their type check use this
 * one copy, so a `.vue` file is never read by two versions.
 */
export class VueTools {
  /**
   * @param directory - The `vue-tsc` package's directory.
   */
  private constructor(private readonly directory: string) {}

  /**
   * The tools of the `vue-tsc` the module at `root` has installed, else the one this package
   * resolves (an optional peer).
   *
   * @param root - The module's directory.
   * @returns The tools, or `undefined` when there is no `vue-tsc`.
   */
  public static async load(root: string): Promise<VueTools | undefined> {
    const directory =
      (await new PackageResolver(root).realDirectory('vue-tsc')) ??
      VueTools.ownDirectory();
    return directory === undefined ? undefined : new VueTools(directory);
  }

  /**
   * {@link load}, or a failure naming what to install for `what`.
   *
   * @param root - The module's directory.
   * @param what - What needs the tools.
   * @returns The tools.
   * @throws {Error} When there is no `vue-tsc`.
   */
  public static async required(root: string, what: string): Promise<VueTools> {
    const tools = await VueTools.load(root);
    if (!tools) {
      throw new Error(`${what}; install vue-tsc`);
    }
    return tools;
  }

  /**
   * The TypeScript `vue-tsc` runs on.
   *
   * @returns The compiler.
   */
  public get ts(): TS {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- require returns the compiler installed next to vue-tsc, and nothing can check that it is the version the types describe
    return this.require()('typescript') as TS;
  }

  /**
   * A `createProgram` reading `.vue` files through Vue's language tooling, with the Vue options
   * of `tsconfig`. Vue's language core shares each `.vue` file's generated code among every
   * program created with the same options, and a program created later can regenerate it (a
   * `generic` script does), which leaves an earlier program unable to map its diagnostics back to
   * the file: read a program's diagnostics before creating the next one.
   *
   * @param tsconfig - The tsconfig the program is typed with.
   * @returns The `createProgram` function.
   */
  public createProgram(tsconfig: string): TS['createProgram'] {
    const fromVueTsc = this.require();
    const ts = this.ts;
    // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- require returns the language core installed next to vue-tsc, and nothing can check that it is the version the types describe
    const core = fromVueTsc('@vue/language-core') as VueLanguageCore;
    // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- require returns the Volar package installed next to vue-tsc, and nothing can check that it is the version the types describe
    const volar = fromVueTsc('@volar/typescript') as VolarTypescript;
    const { vueOptions } = core.createParsedCommandLine(ts, ts.sys, tsconfig);
    return volar.proxyCreateProgram(
      ts,
      ts.createProgram,
      (tsModule, programOptions) => [
        core.createVueLanguagePlugin(
          tsModule,
          programOptions.options,
          vueOptions,
          (id) => id,
        ),
      ],
    );
  }

  /**
   * A `require` that resolves from `vue-tsc`.
   *
   * @returns The function.
   */
  private require(): ReturnType<typeof createRequire> {
    return new PackageResolver(this.directory).require();
  }

  /**
   * The `vue-tsc` this package resolves.
   *
   * @returns Its directory, when it is installed.
   */
  private static ownDirectory(): string | undefined {
    try {
      return path.dirname(
        createRequire(import.meta.url).resolve('vue-tsc/package.json'),
      );
    } catch {
      return undefined;
    }
  }
}
