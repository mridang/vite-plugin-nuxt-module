import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import nodePath from 'node:path';
import { afterEach, describe, expect, it } from '@jest/globals';

import { SpecifierRewriter } from '../src/specifier-rewriter.js';
import type { SpecifierScope } from '../src/specifier-rewriter.js';

const directories: string[] = [];
async function tree(files: Record<string, string>): Promise<string> {
  const root = await realpath(
    await mkdtemp(nodePath.join(tmpdir(), 'nuxt-plugin-test-')),
  );
  directories.push(root);
  for (const [path, content] of Object.entries(files)) {
    await mkdir(nodePath.dirname(nodePath.join(root, path)), {
      recursive: true,
    });
    await writeFile(nodePath.join(root, path), content);
  }
  return root;
}
afterEach(async () => {
  for (const d of directories.splice(0)) {
    await rm(d, { recursive: true, force: true });
  }
});

const layout = {
  'src/module.ts': '',
  'src/utils/headers.ts': '',
  'src/other.ts': '',
  'src/runtime/plugins/a.ts': '',
  'src/runtime/shared/b.ts': '',
  'src/runtime/components/C.vue': '',
};

const rewriteSpecifier = async (
  specifier: string,
  fromFile: string,
  scope?: SpecifierScope,
): Promise<string> => new SpecifierRewriter(scope).rewrite(specifier, fromFile);

const rewriteImports = async (
  code: string,
  fromFile: string,
  scope?: SpecifierScope,
): Promise<string> => new SpecifierRewriter(scope).imports(code, fromFile);

const rewriteDeclarationImports = async (
  code: string,
  fromFile: string,
  scope?: SpecifierScope,
): Promise<string> =>
  new SpecifierRewriter(scope).declarationImports(code, fromFile);

describe('SpecifierRewriter.rewrite', () => {
  it('adds the per-file extension to a runtime-internal import', async () => {
    const root = await tree(layout);
    const scope = {
      runtimeDir: nodePath.join(root, 'src/runtime'),
      entries: {},
    };
    expect(
      await rewriteSpecifier(
        '../shared/b',
        nodePath.join(root, 'src/runtime/plugins/a.ts'),
        scope,
      ),
    ).toBe('../shared/b.js');
  });

  it("points an extensionless runtime import of a bundled entry at the entry's output, unextended", async () => {
    const root = await tree(layout);
    const scope = {
      runtimeDir: nodePath.join(root, 'src/runtime'),
      entries: {
        [nodePath.join(root, 'src/utils/headers.ts')]: 'utils/headers.mjs',
      },
    };
    expect(
      await rewriteSpecifier(
        '../../utils/headers',
        nodePath.join(root, 'src/runtime/plugins/a.ts'),
        scope,
      ),
    ).toBe('../../utils/headers');
  });

  it('points an extensionless runtime import of the module at the module output, unextended', async () => {
    const root = await tree(layout);
    const scope = {
      runtimeDir: nodePath.join(root, 'src/runtime'),
      entries: { [nodePath.join(root, 'src/module.ts')]: 'module.js' },
    };
    expect(
      await rewriteSpecifier(
        '../../module',
        nodePath.join(root, 'src/runtime/plugins/a.ts'),
        scope,
      ),
    ).toBe('../../module');
  });

  it('keeps the extension of a runtime import of a bundled entry that names one', async () => {
    const root = await tree(layout);
    const scope = {
      runtimeDir: nodePath.join(root, 'src/runtime'),
      entries: {
        [nodePath.join(root, 'src/utils/headers.ts')]: 'utils/headers.mjs',
      },
    };
    expect(
      await rewriteSpecifier(
        '../../utils/headers.ts',
        nodePath.join(root, 'src/runtime/plugins/a.ts'),
        scope,
      ),
    ).toBe('../../utils/headers.mjs');
  });

  it('leaves an import outside the runtime that is not an entry untouched', async () => {
    const root = await tree(layout);
    const scope = {
      runtimeDir: nodePath.join(root, 'src/runtime'),
      entries: {},
    };
    expect(
      await rewriteSpecifier(
        '../../other',
        nodePath.join(root, 'src/runtime/plugins/a.ts'),
        scope,
      ),
    ).toBe('../../other');
  });

  it("points a built source's import of a runtime file at where both are written", async () => {
    const root = await tree({
      'src/utils/headers.ts': '',
      'src/nuxt/runtime/shared/b.ts': '',
    });
    const scope = {
      runtimeDir: nodePath.join(root, 'src/nuxt/runtime'),
      entries: {
        [nodePath.join(root, 'src/utils/headers.ts')]: 'utils/headers.mjs',
      },
    };
    expect(
      await rewriteSpecifier(
        '../nuxt/runtime/shared/b',
        nodePath.join(root, 'src/utils/headers.ts'),
        scope,
      ),
    ).toBe('../runtime/shared/b.js');
  });

  it("points a built source's import of another at where both are written", async () => {
    const root = await tree({
      'src/utils/headers.ts': '',
      'src/utils/merge.ts': '',
      'src/nuxt/runtime/a.ts': '',
    });
    const scope = {
      runtimeDir: nodePath.join(root, 'src/nuxt/runtime'),
      entries: {
        [nodePath.join(root, 'src/utils/headers.ts')]: 'utils/headers.mjs',
        [nodePath.join(root, 'src/utils/merge.ts')]: 'utils/merge.mjs',
      },
    };
    expect(
      await rewriteSpecifier(
        './merge',
        nodePath.join(root, 'src/utils/headers.ts'),
        scope,
      ),
    ).toBe('./merge');
  });

  it('keeps a .vue import and its query', async () => {
    const root = await tree(layout);
    expect(
      await rewriteSpecifier(
        '../components/C.vue?raw',
        nodePath.join(root, 'src/runtime/plugins/a.ts'),
      ),
    ).toBe('../components/C.vue?raw');
  });

  it('points an import of a runtime stylesheet at the CSS it compiles to', async () => {
    const root = await tree({ ...layout, 'src/runtime/assets/main.scss': '' });
    const scope = {
      runtimeDir: nodePath.join(root, 'src/runtime'),
      entries: {},
    };
    expect(
      await rewriteSpecifier(
        '../assets/main.scss',
        nodePath.join(root, 'src/runtime/plugins/a.ts'),
        scope,
      ),
    ).toBe('../assets/main.css');
  });

  it('leaves an import of a Sass partial untouched', async () => {
    const root = await tree({ ...layout, 'src/runtime/assets/_vars.scss': '' });
    const scope = {
      runtimeDir: nodePath.join(root, 'src/runtime'),
      entries: {},
    };
    expect(
      await rewriteSpecifier(
        '../assets/_vars.scss',
        nodePath.join(root, 'src/runtime/plugins/a.ts'),
        scope,
      ),
    ).toBe('../assets/_vars.scss');
  });

  it('leaves a package import untouched', async () => {
    expect(await rewriteSpecifier('vue', '/x/a.ts')).toBe('vue');
  });

  it('rewrites entry imports inside declarations too', async () => {
    const root = await tree(layout);
    const scope = {
      runtimeDir: nodePath.join(root, 'src/runtime'),
      entries: {
        [nodePath.join(root, 'src/utils/headers.ts')]: 'utils/headers.mjs',
      },
    };
    expect(
      await rewriteDeclarationImports(
        `import { x } from "../../utils/headers";`,
        nodePath.join(root, 'src/runtime/plugins/a.d.ts'),
        scope,
      ),
    ).toBe(`import { x } from "../../utils/headers.mjs";`);
  });
});

describe('SpecifierRewriter.declarationImports', () => {
  it('spells a .vue import in a declaration as .vue.js, as module-builder does', async () => {
    const root = await tree(layout);
    const scope = {
      runtimeDir: nodePath.join(root, 'src/runtime'),
      entries: {},
    };
    expect(
      await rewriteDeclarationImports(
        `export type { PictureProps } from "../components/C.vue";`,
        nodePath.join(root, 'src/runtime/plugins/a.d.ts'),
        scope,
      ),
    ).toBe(`export type { PictureProps } from "../components/C.vue.js";`);
  });

  it('keeps the query of a .vue import in a declaration unchanged', async () => {
    const root = await tree(layout);
    const scope = {
      runtimeDir: nodePath.join(root, 'src/runtime'),
      entries: {},
    };
    expect(
      await rewriteDeclarationImports(
        `export type { PictureProps } from "../components/C.vue?raw";`,
        nodePath.join(root, 'src/runtime/plugins/a.d.ts'),
        scope,
      ),
    ).toBe(`export type { PictureProps } from "../components/C.vue?raw";`);
  });

  it('adds .js to an extensionless import of a source outside the runtime in a declaration', async () => {
    const root = await tree(layout);
    const scope = {
      runtimeDir: nodePath.join(root, 'src/runtime'),
      entries: {},
    };
    expect(
      await rewriteDeclarationImports(
        `import type { X } from "../../other";`,
        nodePath.join(root, 'src/runtime/plugins/a.d.ts'),
        scope,
      ),
    ).toBe(`import type { X } from "../../other.js";`);
  });

  it('leaves a directory import in a declaration without an extension', async () => {
    const root = await tree({ ...layout, 'src/lib/index.ts': '' });
    const scope = {
      runtimeDir: nodePath.join(root, 'src/runtime'),
      entries: {},
    };
    expect(
      await rewriteDeclarationImports(
        `import type { X } from "../../lib";`,
        nodePath.join(root, 'src/runtime/plugins/a.d.ts'),
        scope,
      ),
    ).toBe(`import type { X } from "../../lib";`);
  });
});

describe('SpecifierRewriter.imports', () => {
  it('rewrites static, dynamic and re-export specifiers of a module', async () => {
    const root = await tree(layout);
    const code =
      'import "../shared/b";\nexport * from "../shared/b";\nconst m = () => import("../shared/b");\n';
    expect(
      await rewriteImports(
        code,
        nodePath.join(root, 'src/runtime/plugins/a.ts'),
      ),
    ).toBe(
      'import "../shared/b.js";\nexport * from "../shared/b.js";\nconst m = () => import("../shared/b.js");\n',
    );
  });

  it('writes an extensionless import of a bundled entry as module-builder does', async () => {
    const root = await tree(layout);
    const scope = {
      runtimeDir: nodePath.join(root, 'src/runtime'),
      entries: {
        [nodePath.join(root, 'src/utils/headers.ts')]: 'utils/headers.mjs',
      },
    };
    expect(
      await rewriteImports(
        'import { x } from "../../utils/headers";\n',
        nodePath.join(root, 'src/runtime/plugins/a.ts'),
        scope,
      ),
    ).toBe('import { x } from "../../utils/headers";\n');
  });
});
