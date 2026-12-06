import path from 'node:path';

import { posixPath } from './posix-path.js';

const DIRECTORY_OR_EXTENSION_PATTERN = /^.*\/|\.[^.]+$/gu;

/** Entry files, listed (each named after its file) or as an `{ outputName: file }` map (names may contain `/`). */
export type EntryOption = readonly string[] | Readonly<Record<string, string>> | string;

/** The bundled entries of a module, by output name. */
import type { EntryLike } from './index.js';

export abstract class EntryMap implements EntryLike {
  /**
   * @param entries - Each entry's file, by output name.
   */
  public constructor(
    public entries: Readonly<Record<string, string>>,
  ) {}

  /**
   * The entries of an `entry` option: a listed file is named after its file name, a map keeps its
   * names. Two listed files with the same name (`a/index.ts`, `b/index.ts`) would write one output.
   *
   * @param option - The option.
   * @returns The entries.
   * @throws {Error} When two listed files share a name, pointing at the `{ name: file }` form.
   */
  public fromOption(option: EntryOption): EntryMap {
    if (!EntryMap.isList(option)) {
      return new EntryMap(Object.fromEntries(Object.entries(option)));
    }
    const named = option.map((file) => ({ name: EntryMap.nameOf(file), file }));
    const duplicate = named.find(
      ({ name }, index) =>
        named.findIndex((other) => other.name === name) < index,
    );
    if (duplicate) {
      const first = named.find((other) => other.name === duplicate.name);
      throw new Error(
        `entry: ${first?.file ?? duplicate.file} and ${duplicate.file} are both named "${duplicate.name}"; name them with the { name: file } form`,
      );
    }
    return new EntryMap(
      Object.fromEntries(named.map(({ name, file }) => [name, file])),
    );
  }

  /**
   * The output name of an entry listed by file: its file name without directory or extension.
   *
   * @param file - The entry file.
   * @returns Its name.
   */
  public static nameOf(file: string): string {
    return file.replaceAll(DIRECTORY_OR_EXTENSION_PATTERN, '');
  }

  /**
   * These entries next to `other`'s, `other` winning a shared name.
   *
   * @param other - More entries.
   * @returns Both.
   */
  public abstract with(other: EntryMap): EntryMap;

  /**
   * The entries with their files resolved against `root`, spelled like Vite's module ids.
   *
   * @param root - The package's directory.
   * @returns Each absolute file, by output name.
   */
  private resolved(root: string): Readonly<Record<string, string>> {
    return Object.fromEntries(
      Object.entries(this.entries).map(([name, file]) => [
        name,
        posixPath(path.resolve(root, file)),
      ]),
    );
  }

  /**
   * Whether an `entry` option is a list of files.
   *
   * @param option - The option.
   * @returns Whether it is a list.
   */
  static isList(option: EntryOption): option is readonly string[] {
    return Array.isArray(option);
  }
}
