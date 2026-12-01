/** A chunk, as far as its file name depends on it. */
interface NamedChunk {
  readonly isDynamicEntry?: boolean;
}

/** The fallback name of a package with no name of its own, as unbuild names it. */
const DEFAULT_NAME = 'default';

/**
 * The file names of the chunks a bundle splits off its entries, as `nuxt-module-build` (unbuild)
 * names them: code the entries share goes to `shared/<package>.[hash]<extension>`, named after the
 * package without its scope (`@nuxt/icon` → `icon`), and a dynamically imported module to
 * `chunks/[name]<extension>`.
 */
export class ChunkNames {
  /**
   * @param name - The package's name, without its scope.
   */
  public constructor(private readonly name: string) {}

  /**
   * The chunk names of a package.
   *
   * @param packageName - The package's name, scoped or not.
   * @returns Its chunk names.
   */
  public static forPackage(packageName: string | undefined): ChunkNames {
    return new ChunkNames(packageName?.split('/').at(-1) || DEFAULT_NAME);
  }

  /**
   * The chunk file names of one output.
   *
   * @param extension - The extension of its files.
   * @returns Rolldown's `chunkFileNames` function.
   */
  public fileNames(extension: string): (chunk: NamedChunk) => string {
    return (chunk) =>
      chunk.isDynamicEntry
        ? `chunks/[name]${extension}`
        : `shared/${this.name}.[hash]${extension}`;
  }
}
