import { IMPLICIT_DEPENDENCY, PLUGIN_PREFIX } from './defaults.js';
import { Matchers } from './matchers.js';
import { PackageManifest } from './package-json.js';
import type { Matcher } from './matchers.js';
import type { Plugin } from 'vite';

const QUERY_OR_HASH_SUFFIX_PATTERN = /[?#].*/su;
const NODE_MODULES = '/node_modules/';

/** What the check reads from the build's options. */
interface ImplicitDependencyOptions {
  readonly root: string;
  readonly bundle: readonly Matcher[];
}

/**
 * Warns (and so, under the warnings-as-errors policy, fails the build) for every package inlined
 * into the module bundle that the module neither depends on nor lists in `bundle`: a
 * devDependency or a package it only reaches through another one. `nuxt-module-build` fails the
 * same way ("Implicitly bundling …"); `bundle` is the opt-in, like unbuild's `inlineDependencies`.
 */
export class ImplicitDependencies {
  /** The packages already reported in this build. */
  #reported: ReadonlySet<string> = new Set<string>();

  /**
   * @param options - Reads the build's options, once Vite has resolved its config.
   */
  public constructor(
    private readonly options: () => ImplicitDependencyOptions,
  ) {}

  /**
   * The package a module id inside `node_modules` belongs to (`…/node_modules/@a/b/x.js` → `@a/b`).
   *
   * @param id - A module id.
   * @returns The package name, or `undefined` outside `node_modules`.
   */
  public static packageOf(id: string): string | undefined {
    const file = id
      .replace(QUERY_OR_HASH_SUFFIX_PATTERN, '')
      .replaceAll('\\', '/');
    const at = file.lastIndexOf(NODE_MODULES);
    if (at === -1) {
      return undefined;
    }
    const [scope = '', name = ''] = file
      .slice(at + NODE_MODULES.length)
      .split('/');
    return scope.startsWith('@') ? `${scope}/${name}` : scope || undefined;
  }

  /**
   * The Vite plugin that warns while modules load.
   *
   * @returns The plugin.
   */
  public plugin(): Plugin {
    const check = async (id: string): Promise<string | undefined> => {
      const name = ImplicitDependencies.packageOf(id);
      if (!name || this.#reported.has(name)) {
        return undefined;
      }
      const { root, bundle } = this.options();
      if (new Matchers(bundle).matches(name)) {
        return undefined;
      }
      this.#reported = new Set([...this.#reported, name]);
      const manifest = await PackageManifest.read(root);
      return name === manifest.name ? undefined : name;
    };
    return {
      name: `${PLUGIN_PREFIX}:implicit-dependencies`,
      apply: 'build',
      enforce: 'pre',
      buildStart: () => {
        this.#reported = new Set<string>();
      },
      async load(id) {
        const name = await check(id);
        if (name) {
          // eslint-disable-next-line unicorn/no-this-outside-of-class -- a rollup plugin hook receives its plugin context as this
          this.warn({
            code: IMPLICIT_DEPENDENCY,
            message: `Implicitly bundling "${name}" into the module: it is not one of the module's dependencies or peerDependencies. Declare it, or list it in \`bundle\` to inline it on purpose.`,
          });
        }
      },
    };
  }
}
