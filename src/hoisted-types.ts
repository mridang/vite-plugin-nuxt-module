import path from 'node:path';

import { firstFound } from './exists.js';
import { PackageResolver } from './resolve.js';

/**
 * Packages a module's declaration names types from without depending on them: `defineNuxtModule()`
 * returns `@nuxt/schema`'s `NuxtModule`, and a module usually depends on `@nuxt/kit` alone.
 */
const NUXT_HOISTED_TYPES: readonly string[] = ['@nuxt/schema'];

/** The Nuxt packages a hoisted type package is looked for through, in order. */
const HOISTED_FROM: readonly string[] = ['@nuxt/kit', 'nuxt'];

/**
 * The types Nuxt hoists for a module, as `.nuxt/tsconfig.json` and `nuxt-module-build` do: without
 * them a module that depends on `@nuxt/kit` only fails with TS2742 / TS2883 ("cannot be named
 * without a reference to @nuxt/schema").
 */
export class HoistedTypes {
  /**
   * @param root - The module's directory.
   */
  public constructor(private readonly root: string) {}

  /**
   * `paths` that let the declaration emitter name the hoisted types: each hoisted package, from
   * the module or else from where its Nuxt packages have it, and `#app/nuxt`.
   *
   * @returns The paths.
   */
  public async paths(): Promise<Record<string, string[]>> {
    const resolver = new PackageResolver(this.root);
    const directories = await Promise.all(
      NUXT_HOISTED_TYPES.map(async (name) => this.directory(name)),
    );
    const nuxt = await resolver.realDirectory('nuxt');
    return {
      ...Object.fromEntries(
        NUXT_HOISTED_TYPES.flatMap((name, index) => {
          const dir = directories[index];
          return dir
            ? [
                [name, [dir]],
                [`${name}/*`, [`${dir}/*`]],
              ]
            : [];
        }),
      ),
      ...(nuxt ? { '#app/nuxt': [path.join(nuxt, 'dist/app/nuxt')] } : {}),
    };
  }

  /**
   * Where a hoisted package is installed: the module's own copy, else its Nuxt packages' copy.
   *
   * @param name - The package.
   * @returns Its real directory, when found.
   */
  private async directory(name: string): Promise<string | undefined> {
    const resolver = new PackageResolver(this.root);
    const own = await resolver.realDirectory(name);
    if (own) {
      return own;
    }
    return firstFound(HOISTED_FROM, async (via) => {
      const viaDir = await resolver.realDirectory(via);
      return viaDir
        ? new PackageResolver(viaDir).realDirectory(name)
        : undefined;
    });
  }
}
