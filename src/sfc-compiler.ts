import { firstFound } from './exists.js';
import { PackageResolver } from './resolve.js';
import { SfcTransformer } from './vue-sfc.js';

/** What `vue/compiler-sfc` is imported as. */
const COMPILER_SFC = 'vue/compiler-sfc';

/** The packages a module gets Vue through when it does not depend on it, in the order they are tried. */
const VUE_CARRIERS: readonly string[] = ['nuxt', 'nuxt-nightly', 'nuxt3'];

/** A component's script block, as `vue/compiler-sfc` parses it. */
export interface ScriptBlock {
  readonly content: string;
  readonly lang?: string;
}

/** The part of `vue/compiler-sfc` that reads a component's script blocks. */
export interface SfcCompiler {
  parse: (
    source: string,
    options: { filename: string },
  ) => {
    descriptor: {
      script: ScriptBlock | null;
      scriptSetup: ScriptBlock | null;
    };
  };
}

/**
 * Vue's SFC compiler for a module, from wherever the module reaches Vue: its own dependencies,
 * else the Nuxt it builds against (which depends on Vue), else the chain `vue-sfc-transformer` is
 * found through (`@nuxt/module-builder` → `unbuild` → `mkdist`, where Vue is the transformer's
 * peer). A module usually gets Vue only through Nuxt, so under a strict (pnpm) layout it is not
 * resolvable from the module root.
 */
export class SfcCompilerLoader {
  /**
   * @param root - The module's directory.
   */
  public constructor(private readonly root: string) {}

  /**
   * The compiler.
   *
   * @returns `vue/compiler-sfc`.
   * @throws {Error} When Vue is reachable from none of the places it is looked for.
   */
  public async load(): Promise<SfcCompiler> {
    const bases = await this.bases();
    const compiler = await firstFound(bases, async (base) =>
      new PackageResolver(base)
        .import<SfcCompiler>(COMPILER_SFC)
        .catch((): undefined => undefined),
    );
    if (!compiler) {
      throw new Error(
        `nuxtModule: the runtime has .vue files, but vue is installed neither in ${this.root} nor in its nuxt or @nuxt/module-builder`,
      );
    }
    return compiler;
  }

  /**
   * The directories Vue is looked for from, in order.
   *
   * @returns The module root, the Nuxt packages it has, then the transformer's chain.
   */
  private async bases(): Promise<readonly string[]> {
    const resolver = new PackageResolver(this.root);
    const carriers = await Promise.all(
      VUE_CARRIERS.map(async (name) => resolver.realDirectory(name)),
    );
    const chain = await SfcTransformer.chain(this.root);
    return [
      this.root,
      ...carriers.filter((dir): dir is string => dir !== undefined),
      ...chain,
    ];
  }
}
