import { readFile } from 'node:fs/promises';
import nodePath from 'node:path';
import { describe, expect, it } from '@jest/globals';
import ts from 'typescript';

import { ModuleDeclarations } from '../src/module-declarations.js';
import { TsconfigProjects } from '../src/tsconfig-projects.js';
import { tree } from './utils/starter-module.js';

/** A module laid out like module-builder 2's, with `.nuxt/tsconfig.node.json` written. */
async function module(files: Record<string, string> = {}): Promise<string> {
  return tree({
    'package.json': JSON.stringify({ name: 'mod', type: 'module' }),
    'tsconfig.json': JSON.stringify({
      files: [],
      references: [{ path: './.nuxt/tsconfig.node.json' }],
    }),
    '.nuxt/tsconfig.node.json': JSON.stringify({
      compilerOptions: {
        strict: true,
        module: 'ESNext',
        moduleResolution: 'Bundler',
        target: 'ES2022',
        skipLibCheck: true,
        types: [],
        paths: { '#build/*': ['./*'] },
      },
      include: ['../src/module.ts'],
    }),
    'src/module.ts':
      'import { helper } from "./helper";\nexport { helper };\nexport default { name: "mod" };\n',
    'src/helper.ts':
      'import type { Route } from "#build/route";\nexport const helper = (route: Route): Route => route;\n',
    ...files,
  });
}

/** Writes the declarations of the module at `root`, returning the errors. */
async function declare(root: string): Promise<string[]> {
  const projects = await TsconfigProjects.read(ts, root);
  const project = TsconfigProjects.parse(
    ts,
    nodePath.join(root, '.nuxt/tsconfig.node.json'),
    false,
  );
  return new ModuleDeclarations(
    ts,
    root,
    nodePath.join(root, '.nuxt/module-builder/declarations'),
  ).write({
    project,
    entry: nodePath.join(root, 'src/module.ts'),
    roots: [nodePath.join(root, 'src/module.ts')],
    paths: { mod: [nodePath.join(root, 'src/module')] },
    imports: await ModuleDeclarations.dependencyImports(root, projects),
  });
}

/** A declaration written under `.nuxt/module-builder/declarations`. */
async function declared(root: string, file: string): Promise<string> {
  return readFile(
    nodePath.join(root, '.nuxt/module-builder/declarations', file),
    'utf8',
  );
}

describe('ModuleDeclarations.write', () => {
  it('declares each file the entry reaches, with specifiers into the declarations', async () => {
    const root = await module();
    expect(await declare(root)).toEqual([]);
    expect(await declared(root, 'src/module.d.ts')).toBe(
      'import { helper } from "./helper.js";\nexport { helper };\ndeclare const _default: {\n    name: string;\n};\nexport default _default;\n',
    );
  });

  it('puts back the #build imports TypeScript leaves out', async () => {
    const root = await module();
    await declare(root);
    expect(await declared(root, 'src/helper.d.ts')).toBe(
      "import type { Route } from '#build/route';\nexport declare const helper: (route: Route) => Route;\n",
    );
  });

  it("writes module.d.mts and types.d.mts over the entry's declaration", async () => {
    const root = await module();
    await declare(root);
    expect(await declared(root, 'module.d.mts')).toBe(
      "export * from './src/module.js'\nexport { default } from './src/module.js'\n",
    );
  });

  it('reports a file whose declaration cannot be emitted and writes the others', async () => {
    const root = await module({
      'src/module.ts':
        'import { helper } from "./helper";\nexport { helper };\nexport const broken = ;\nexport default {};\n',
    });
    const errors = await declare(root);
    expect([
      errors.some((error) => error.startsWith('src/module.ts(3,')),
      await declared(root, 'src/helper.d.ts').then(({ length }) => length > 0),
    ]).toEqual([true, true]);
  });
});

describe('ModuleDeclarations.sources', () => {
  it('lists the files an error names, with their positions', () => {
    expect(
      ModuleDeclarations.sources('/m', [
        'src/a.ts(3,4): error TS1109: Expression expected.',
        'src/b.ts: no declaration was emitted',
      ]),
    ).toEqual(['/m/src/a.ts:3:4', '/m/src/b.ts']);
  });
});

describe('ModuleDeclarations.dependencyImports', () => {
  it("imports each package the referenced projects' files import, once", async () => {
    const root = await module({
      'src/module.ts':
        'import ts from "typescript";\nimport type { A } from "typescript/lib/x";\nimport missing from "not-installed";\nexport default { ts, missing } as unknown as A;\n',
    });
    const projects = await TsconfigProjects.read(ts, root);
    const file = await ModuleDeclarations.dependencyImports(root, projects);
    expect(file && (await readFile(file, 'utf8'))).toBe(
      "import type {} from 'typescript'\nexport {}\n",
    );
  });
});
