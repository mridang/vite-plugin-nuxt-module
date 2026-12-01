import { readFile } from 'node:fs/promises';

import { PackageResolver } from './resolve.js';
import { SfcSnippets } from './sfc-snippets.js';
import type { LoaderInput, LoaderOutput } from './sfc-snippets.js';

/**
 * Where `vue-sfc-transformer` is looked for after the module itself: the packages `nuxt-module-build`
 * reaches it through (`@nuxt/module-builder` → `unbuild` → `mkdist`), each resolved from the previous.
 */
const SFC_TRANSFORMER_CHAIN: readonly string[] = [
  '@nuxt/module-builder',
  'unbuild',
  'mkdist',
];

/** The mkdist loader entry of `vue-sfc-transformer`. */
const SFC_TRANSFORMER = 'vue-sfc-transformer/mkdist';

/** Mkdist's `vueLoader`, as `vue-sfc-transformer` exports it. */
export interface VueLoader {
  vueLoader(
    input: LoaderInput & { readonly path: string; readonly srcPath: string },
    context: {
      readonly options: { readonly esbuild: Record<string, never> };
      readonly loadFile: (file: LoaderInput) => Promise<LoaderOutput[]>;
    },
  ): Promise<readonly { readonly contents: string }[] | undefined>;
}

/** The loader per module root, so each is imported once. */
const LOADERS = new Map<string, Promise<VueLoader>>();

/**
 * Runtime `.vue` files with their TypeScript stripped and their Sass compiled, the way `mkdist`
 * does, through `vue-sfc-transformer` from the module's own dependencies, else from the copy
 * `nuxt-module-build` would have used.
 */
export class SfcTransformer {
  /**
   * @param root - The module's directory.
   */
  public constructor(private readonly root: string) {}

  /**
   * `root`, then the installed directory of each package in `chain`: resolved from the previous
   * one found (its own dependency), else from `root`. A package installed nowhere is skipped.
   *
   * @param root - The module's directory.
   * @param chain - The packages, in order.
   * @returns The directories found.
   */
  public static async dependencyChain(
    root: string,
    chain: readonly string[],
  ): Promise<string[]> {
    return chain.reduce<Promise<string[]>>(
      async (previous, name) => {
        const directories = await previous;
        const from = directories.at(-1) ?? root;
        const found =
          (await new PackageResolver(from).realDirectory(name)) ??
          (from === root
            ? undefined
            : await new PackageResolver(root).realDirectory(name));
        return found ? [...directories, found] : directories;
      },
      Promise.resolve([root]),
    );
  }

  /**
   * The directories `vue-sfc-transformer` is looked for in: the module, then each package of
   * `nuxt-module-build`'s chain it has installed.
   *
   * @param root - The module's directory.
   * @returns The directories, in order.
   */
  public static async chain(root: string): Promise<string[]> {
    return SfcTransformer.dependencyChain(root, SFC_TRANSFORMER_CHAIN);
  }

  /**
   * `vue-sfc-transformer`: a module usually declares only `@nuxt/module-builder`, so with a strict
   * (pnpm) layout the transformer is reachable only through its `@nuxt/module-builder` → `unbuild`
   * → `mkdist` chain.
   *
   * @returns Its `vueLoader`.
   * @throws {Error} When it is installed nowhere along the chain.
   */
  public async loader(): Promise<VueLoader> {
    const cached = LOADERS.get(this.root);
    if (cached) {
      return cached;
    }
    const loading = this.importLoader();
    // eslint-disable-next-line functional/immutable-data -- the module-level cache keeps one loader per root
    LOADERS.set(this.root, loading);
    return loading;
  }

  /**
   * One runtime `.vue` file, transformed.
   *
   * @param from - The absolute file.
   * @param relativeFile - Its path in the runtime directory, for the error.
   * @returns The transformed component.
   * @throws {Error} When the transformer returns nothing.
   */
  public async transform(from: string, relativeFile: string): Promise<string> {
    const loader = await this.loader();
    const outputs = await loader.vueLoader(
      {
        extension: '.vue',
        path: from,
        srcPath: from,
        getContents: async () => readFile(from, 'utf8'),
      },
      {
        options: { esbuild: {} },
        loadFile: new SfcSnippets(this.root).loader(),
      },
    );
    const output = outputs?.at(0);
    if (!output) {
      throw new Error(
        `vue-sfc-transformer returned nothing for ${relativeFile}`,
      );
    }
    return output.contents;
  }

  /**
   * Imports the transformer from each package of the chain in turn until one has it.
   *
   * @returns Its `vueLoader`.
   * @throws {Error} When none has it, with each failure.
   */
  private async importLoader(): Promise<VueLoader> {
    const bases = await SfcTransformer.chain(this.root);
    const attempts = await bases.reduce<
      Promise<{ readonly loader?: VueLoader; readonly errors: string[] }>
    >(
      async (previous, base) => {
        const sofar = await previous;
        if (sofar.loader) {
          return sofar;
        }
        try {
          return {
            loader: await new PackageResolver(base).import<VueLoader>(
              SFC_TRANSFORMER,
            ),
            errors: sofar.errors,
          };
        } catch (error) {
          return { errors: [...sofar.errors, String(error)] };
        }
      },
      Promise.resolve({ errors: [] }),
    );
    if (!attempts.loader) {
      throw new Error(
        `nuxtModule: the runtime has .vue files; install vue-sfc-transformer to strip their TypeScript (${attempts.errors.join('; ')})`,
      );
    }
    return attempts.loader;
  }
}
