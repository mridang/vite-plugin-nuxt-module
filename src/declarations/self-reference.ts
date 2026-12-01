import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { exists } from '../exists.js';
import { isRecord } from '../is-record.js';
import { Matchers } from '../matchers.js';
import { PackageManifest } from '../package-json.js';
import { posixPath } from '../posix-path.js';
import { PackageResolver } from '../resolve.js';
import { Tsconfig } from '../tsconfig.js';
import { walk } from '../walk.js';

const DECLARATION_FILE_PATTERN = /\.d\.[cm]?ts$/u;
const JS_FILE_PATTERN = /\.([cm]?)js$/u;

/** Source extensions a declaration file can be generated from. */
const SOURCE_EXTENSIONS: readonly string[] = ['.ts', '.tsx', '.mts', '.cts'];

/** What {@link SelfReference.options} adds to the declaration step's options. */
export interface SelfReferenceOptions {
  readonly compilerOptions?: { readonly paths: Record<string, string[]> };
  readonly aliasesExclude?: RegExp[];
}

/**
 * A package's imports of its own name (`import config from "next-intl/config"`). The declaration
 * step pins TypeScript's `outDir` to the package root, so such an import no longer maps the
 * exports' `types` target back to the source: this maps each self-reference to its source file,
 * and keeps the specifier bare in the output.
 */
export class SelfReference {
  /**
   * @param root - The package's directory.
   * @param dtsOutDir - Where the declarations are written.
   * @param entryRoot - The directory holding the sources.
   * @param tsconfig - The tsconfig the declarations are emitted with.
   * @param entries - Each bundled entry's source file, by output name.
   */
  public constructor(
    private readonly root: string,
    private readonly dtsOutDir: string,
    private readonly entryRoot: string,
    private readonly tsconfig: string,
    private readonly entries: Readonly<Record<string, string>> = {},
  ) {}

  /**
   * The declaration file an exports-map entry gives consumers: a `.d.ts` string, the first `types`
   * condition, else the declaration next to its JavaScript target (`./dist/module.mjs` →
   * `./dist/module.d.mts`), which is where TypeScript looks when `exports` names no types.
   *
   * @param entry - The entry.
   * @returns The declaration file, when it names one.
   */
  public static typesTarget(entry: unknown): string | undefined {
    if (typeof entry === 'string') {
      return DECLARATION_FILE_PATTERN.test(entry)
        ? entry
        : SelfReference.declarationOf(entry);
    }
    if (!isRecord(entry)) {
      return undefined;
    }
    if (typeof entry.types === 'string') {
      return entry.types;
    }
    return Object.values(entry)
      .values()
      .map((nested) => SelfReference.typesTarget(nested))
      .find(Boolean);
  }

  /**
   * The declaration TypeScript looks for next to a JavaScript file.
   *
   * @param file - The JavaScript file.
   * @returns Its declaration, or `undefined` for a file that is not JavaScript.
   */
  private static declarationOf(file: string): string | undefined {
    const match = JS_FILE_PATTERN.exec(file);
    return match ? `${file.slice(0, match.index)}.d.${match[1]}ts` : undefined;
  }

  /**
   * `paths` for every `exports` subpath whose `types` target lies in the declaration output,
   * pointing at the source file it is generated from (the entry of that name, else the file at the
   * same path under the source root), merged over the tsconfig's own `paths` made absolute.
   *
   * @returns The options, empty when no source imports the package's own name.
   */
  public async options(): Promise<SelfReferenceOptions> {
    const manifest = await PackageManifest.read(this.root);
    const name = manifest.name;
    const exportsField = manifest.exports;
    if (!name || !isRecord(exportsField) || !(await this.importsItself(name))) {
      return {};
    }
    const map = Object.keys(exportsField).some((key) => key.startsWith('.'))
      ? exportsField
      : { '.': exportsField };
    const found = await Promise.all(
      Object.entries(map).map(async ([subpath, target]) =>
        this.mapping(subpath, target),
      ),
    );
    const paths = Object.fromEntries(
      found.flatMap((entry): [string, string[]][] =>
        entry
          ? [
              [
                entry.subpath === '.'
                  ? name
                  : `${name}${entry.subpath.slice(1)}`,
                [entry.source],
              ],
            ]
          : [],
      ),
    );
    if (Object.keys(paths).length === 0) {
      return {};
    }
    const tsconfig = new Tsconfig(this.tsconfig);
    const own = (await exists(this.tsconfig))
      ? tsconfig.absolutePaths(
          tsconfig.parse(await new PackageResolver(this.root).typescript())
            .options,
        )
      : {};
    return {
      compilerOptions: { paths: { ...own, ...paths } },
      aliasesExclude: Object.keys(paths).map(
        (key) => new RegExp(`^${Matchers.escape(key)}$`, 'u'),
      ),
    };
  }

  /**
   * The source file one `exports` subpath's types are generated from.
   *
   * @param subpath - The subpath.
   * @param target - Its exports-map value.
   * @returns The subpath and its source, when its types are written by this build.
   */
  private async mapping(
    subpath: string,
    target: unknown,
  ): Promise<
    { readonly subpath: string; readonly source: string } | undefined
  > {
    const types = SelfReference.typesTarget(target);
    const relativeTypes = types
      ? path.relative(this.dtsOutDir, path.resolve(this.root, types))
      : '..';
    if (!types || subpath.includes('*') || relativeTypes.startsWith('..')) {
      return undefined;
    }
    const name = posixPath(relativeTypes.replace(DECLARATION_FILE_PATTERN, ''));
    const base = path.resolve(this.entryRoot, name);
    const candidates = SOURCE_EXTENSIONS.map((extension) => base + extension);
    const present = await Promise.all(
      candidates.map(async (file) => exists(file)),
    );
    const source =
      this.entries[name] ?? candidates.find((_, index) => present[index]);
    return source ? { subpath, source } : undefined;
  }

  /**
   * Whether a source file under the source root names package `name` (`"name"` or `"name/…"`).
   *
   * @param name - The package's name.
   * @returns Whether one does.
   */
  private async importsItself(name: string): Promise<boolean> {
    if (!(await exists(this.entryRoot))) {
      return false;
    }
    const files = await walk(this.entryRoot);
    const texts = await Promise.all(
      files.map(async (file) =>
        readFile(path.join(this.entryRoot, file), 'utf8'),
      ),
    );
    return texts.some(
      (text) =>
        text.includes(`"${name}"`) ||
        text.includes(`"${name}/`) ||
        text.includes(`'${name}`),
    );
  }
}
