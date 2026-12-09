import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { exists, firstFound } from './exists.js';
import { PackageResolver } from './resolve.js';

/** The packages `jiti` is looked for through after the module itself, in order. */
const JITI_CARRIERS: readonly string[] = ['nuxt', '@nuxt/kit'];

/**
 * A stand-in for the built module while `nuxi prepare` runs, like `nuxt-module-build build --stub`
 * writes: it loads the module's source through `jiti`. A repository whose `.nuxtrc` (or Nuxt
 * config) lists the module by its own package name has Nuxt resolve that name to the build
 * output, which does not exist before the first build.
 */
export class ModuleStub {
  /**
   * @param root - The module's directory.
   * @param source - The module's source file, absolute.
   * @param file - Where the built module is written, absolute.
   */
  public constructor(
    private readonly root: string,
    private readonly source: string,
    private readonly file: string,
  ) {}

  /**
   * Writes the stub, unless a build is already there or `jiti`, which Nuxt always brings, is
   * installed nowhere the module reaches (Nuxt then could not load it either).
   *
   * @returns Whether it wrote one (and so should remove it).
   */
  public async write(): Promise<boolean> {
    const jiti = await ModuleStub.jiti(this.root);
    if (jiti === undefined || (await exists(this.file))) {
      return false;
    }
    await mkdir(path.dirname(this.file), { recursive: true });
    await writeFile(
      this.file,
      [
        `import { createJiti } from ${JSON.stringify(pathToFileURL(jiti).href)};`,
        'const jiti = createJiti(import.meta.url, { interopDefault: true });',
        `const loaded = await jiti.import(${JSON.stringify(this.source)}, { default: true });`,
        'export default loaded;',
        '',
      ].join('\n'),
    );
    return true;
  }

  /**
   * Removes the stub.
   *
   * @returns Nothing once it is gone.
   */
  public async remove(): Promise<void> {
    await rm(this.file, { force: true });
  }

  /**
   * `jiti`'s entry: the module's own, else the copy its Nuxt packages bring.
   *
   * @param root - The module's directory.
   * @returns The entry file, when one is installed.
   */
  public static async jiti(root: string): Promise<string | undefined> {
    const resolver = new PackageResolver(root);
    return (
      (await resolver.find('jiti')) ??
      firstFound(JITI_CARRIERS, async (name) => {
        const carrier = await resolver.realDirectory(name);
        return carrier ? new PackageResolver(carrier).find('jiti') : undefined;
      })
    );
  }
}
