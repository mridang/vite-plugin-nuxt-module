import { access, copyFile, mkdir, readdir, stat } from 'node:fs/promises';
import path from 'node:path';

export const pathExists = async (file: string): Promise<boolean> =>
  access(file)
    .then(() => true)
    .catch(() => false);

/**
 * Copy a directory tree. A stable stand-in for `fs.cp`, which is experimental before Node 22.3.
 * @param source - Directory to copy.
 * @param destination - Directory to create.
 */
export async function copyDirectory(
  source: string,
  destination: string,
): Promise<void> {
  await mkdir(destination, { recursive: true });
  const entries = await readdir(source, { withFileTypes: true });
  await Promise.all(
    entries.map(async (entry) => {
      const from = path.join(source, entry.name);
      const to = path.join(destination, entry.name);
      await (entry.isDirectory()
        ? copyDirectory(from, to)
        : copyFile(from, to));
    }),
  );
}

/** The modification time of a file, in milliseconds. */
export async function modifiedAt(file: string): Promise<number> {
  const stats = await stat(file);
  return stats.mtimeMs;
}
