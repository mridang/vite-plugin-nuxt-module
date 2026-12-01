import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import nodePath from 'node:path';
import { afterEach, describe, expect, it } from '@jest/globals';

import {
  applyEdits,
  rewriteDeclarationImports,
  rewriteImports,
  rewriteSpecifier,
  runtimeOutName,
  sourceFileOf,
  specifierEdits,
} from '../src/specifiers.js';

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

describe('runtimeOutName', () => {
  it.each([
    ['plugin.ts', 'plugin.js'],
    ['c.tsx', 'c.js'],
    ['m.mts', 'm.mjs'],
    ['types.d.ts', 'types.d.ts'],
    ['C.vue', 'C.vue'],
    ['assets/main.scss', 'assets/main.css'],
    ['assets/legacy.sass', 'assets/legacy.css'],
  ])('writes %s as %s', (file, expected) => {
    expect(runtimeOutName(file)).toBe(expected);
  });
});

describe('rewriteSpecifier', () => {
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

  it("points a runtime import of a bundled entry at the entry's output", async () => {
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
    ).toBe('../../utils/headers.mjs');
  });

  it('points a runtime import of the module at the module output', async () => {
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
    ).toBe('../../module.js');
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
    ).toBe('./merge.mjs');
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

describe('rewriteImports', () => {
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
});

describe('sourceFileOf', () => {
  it.each([
    ['src/runtime/shared/b', 'src/runtime/shared/b.ts'],
    ['src/runtime/shared/b.js', 'src/runtime/shared/b.ts'],
    ['src/runtime/components/C.vue', 'src/runtime/components/C.vue'],
    ['src/runtime/missing', undefined],
  ])('finds the source of %s', async (target, expected) => {
    const root = await tree(layout);
    expect(await sourceFileOf(nodePath.join(root, target))).toBe(
      expected && nodePath.join(root, expected),
    );
  });
});

describe('specifierEdits', () => {
  const to = (spec: string) => (spec.startsWith('./') ? `.${spec}` : undefined);

  it('finds the specifiers of imports, re-exports, dynamic imports and import types of a module', async () => {
    const code =
      'import a from "./a";\nexport * from "./b";\nexport { c } from "./c";\nconst d = () => import("./d");\nimport e from "pkg";\n';
    expect(applyEdits(code, await specifierEdits(code, 'js', to))).toBe(
      'import a from "../a";\nexport * from "../b";\nexport { c } from "../c";\nconst d = () => import("../d");\nimport e from "pkg";\n',
    );
  });

  it('finds the specifiers of a declaration, import types included, and keeps their quotes', async () => {
    const code =
      'import type { A } from \'./a\';\nexport declare const b: import("./b").B;\n';
    expect(applyEdits(code, await specifierEdits(code, 'dts', to))).toBe(
      'import type { A } from \'../a\';\nexport declare const b: import("../b").B;\n',
    );
  });

  it('leaves strings that merely look like imports alone', async () => {
    const code =
      'const text = \'from "./a"\';\n// import "./b"\nexport const c = import_("./c");\n';
    expect(applyEdits(code, await specifierEdits(code, 'js', to))).toBe(code);
  });

  it('writes a specifier with a quote in it as a JSON string', async () => {
    const code = "import a from './a';\n";
    expect(
      applyEdits(code, await specifierEdits(code, 'js', () => "./it's")),
    ).toBe('import a from "./it\'s";\n');
  });
});
