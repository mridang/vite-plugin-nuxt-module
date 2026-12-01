/**
 * `file` with forward slashes: how Vite and Rolldown spell module ids on every platform, so a path
 * built with `node:path` (backslashes on Windows) compares equal to the id of the same file.
 *
 * @param file - A path.
 * @returns The same path with forward slashes.
 */
export function posixPath(file: string): string {
  return file.replaceAll('\\', '/');
}
