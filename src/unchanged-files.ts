import { createHash } from 'node:crypto';
import { readFile, stat, utimes } from 'node:fs/promises';
import path from 'node:path';

import { walk } from './walk.js';

/** What is known about a file before a step rewrites it. */
interface FileState {
  readonly hash: string;
  readonly atime: number;
  readonly mtime: number;
}

/**
 * The files of directories as they were, so that a step that rewrites them leaves the ones it
 * wrote the same text to with the times they had. A tool that watches modification times, or a
 * task runner that hashes them, then sees only the files that really changed.
 */
export class UnchangedFiles {
  private constructor(private readonly files: ReadonlyMap<string, FileState>) {}

  /**
   * Records the files under `directories`.
   *
   * @param directories - The directories (absolute), each of which may not exist.
   * @returns What was recorded.
   */
  public static async capture(
    directories: readonly string[],
  ): Promise<UnchangedFiles> {
    const lists = await Promise.all(
      directories.map(async (directory) => UnchangedFiles.list(directory)),
    );
    const recorded = await Promise.all(
      lists.flat().map(async (file) => {
        const state = await UnchangedFiles.state(file);
        return [file, state] as const;
      }),
    );
    return new UnchangedFiles(
      new Map(
        recorded.flatMap(([file, state]) => (state ? [[file, state]] : [])),
      ),
    );
  }

  /**
   * Gives each recorded file whose text is still the same its recorded times back.
   *
   * @returns Nothing once restored.
   */
  public async restore(): Promise<void> {
    await Promise.all(
      Array.from(this.files, async ([file, before]) => {
        const after = await UnchangedFiles.state(file);
        if (after?.hash === before.hash && after.mtime !== before.mtime) {
          await utimes(file, before.atime, before.mtime);
        }
      }),
    );
  }

  /**
   * The files under a directory.
   *
   * @param directory - The directory.
   * @returns Their paths, none when it does not exist.
   */
  private static async list(directory: string): Promise<string[]> {
    const found = await walk(directory).catch(() => []);
    return found.map((file) => path.join(directory, file));
  }

  /**
   * A file's hash and times.
   *
   * @param file - The file.
   * @returns Its state, undefined when it cannot be read.
   */
  private static async state(file: string): Promise<FileState | undefined> {
    try {
      const [text, stats] = await Promise.all([readFile(file), stat(file)]);
      return {
        hash: createHash('sha256').update(text).digest('hex'),
        atime: stats.atimeMs / 1000,
        mtime: stats.mtimeMs / 1000,
      };
    } catch {
      return undefined;
    }
  }
}
