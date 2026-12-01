import { mkdir, writeFile } from 'node:fs/promises';
import nodePath from 'node:path';

import { withTools } from './fixture.js';

/** A module root with `files` under it and a fake Sass that wraps the source in a comment. */
export async function moduleRoot(
  files: Record<string, string>,
): Promise<string> {
  const root = await withTools({ name: 'mod', type: 'module' }, {});
  const sass = nodePath.join(root, 'node_modules/sass');
  await mkdir(sass, { recursive: true });
  await writeFile(
    nodePath.join(sass, 'package.json'),
    JSON.stringify({ name: 'sass', type: 'module', exports: './index.js' }),
  );
  await writeFile(
    nodePath.join(sass, 'index.js'),
    // eslint-disable-next-line no-template-curly-in-string -- source text of a fixture module, not a template of this file
    'import { readFileSync } from "node:fs";\nexport const compile = (file) => ({ css: `/* compiled */ ${readFileSync(file, "utf8")}` });\nexport const compileString = () => ({ css: "" });\n',
  );
  for (const [name, text] of Object.entries(files)) {
    await mkdir(nodePath.join(root, name, '..'), { recursive: true });
    await writeFile(nodePath.join(root, name), text);
  }
  await writeFile(nodePath.join(root, 'tsconfig.json'), '{}');
  return root;
}
