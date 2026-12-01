import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from '@jest/globals';

import { AppTypes } from '../../src/declarations/app-types.js';
import { fixture } from '../utils/fixture.js';

/** The diagnostics TypeScript reports for a module whose only line is `source`. */
async function diagnosticsOf(
  source: string,
): Promise<readonly ts.Diagnostic[]> {
  const root = await fixture({ 'a.ts': source }, { link: [] });
  const program = ts.createProgram([path.join(root, 'a.ts')], {
    noEmit: true,
    types: [],
  });
  return ts.getPreEmitDiagnostics(program);
}

describe('AppTypes.isTemplateImport', () => {
  it.each([
    ['import x from "#build/nuxt-icon-client-bundle"; x;', [true]],
    ['import x from "#imports"; x;', [false]],
    ['const n: number = "#build/x"; n;', [false]],
  ])(
    'reads the diagnostic of %s as an app template import: %j',
    async (source, expected) => {
      const diagnostics = await diagnosticsOf(source);
      expect(
        diagnostics.map((diagnostic) =>
          AppTypes.isTemplateImport(ts, diagnostic),
        ),
      ).toEqual(expected);
    },
  );
});

/** The diagnostics TypeScript reports for a program of `files`, the first of them its root. */
async function programDiagnostics(
  files: Record<string, string>,
): Promise<readonly ts.Diagnostic[]> {
  const root = await fixture(files, { link: [] });
  const program = ts.createProgram(
    Object.keys(files).map((file) => path.join(root, file)),
    { noEmit: true, types: [], strict: true },
  );
  return ts.getPreEmitDiagnostics(program);
}

describe('AppTypes.isGenerated', () => {
  it("reads a property that conflicts only with the copy Nuxt generated as the app's", async () => {
    const diagnostics = await programDiagnostics({
      'src/config.ts':
        'declare global {\n  interface AppConfigInput {\n    mdc: { prose: boolean };\n  }\n}\nexport {};\n',
      '.nuxt/schema.d.ts':
        'interface AppConfigInput {\n  mdc: { prose: unknown };\n}\n',
    });
    expect(
      diagnostics
        .filter((diagnostic) => diagnostic.code === 2717)
        .map((diagnostic) => AppTypes.isGenerated(diagnostic)),
    ).toContain(true);
  });

  it("reads a ConfigSchema augmentation that conflicts with @nuxt/schema's own as the app's", async () => {
    const diagnostics = await programDiagnostics({
      'src/module.ts':
        'import type {} from "@nuxt/schema";\ndeclare module "@nuxt/schema" {\n  interface ConfigSchema {\n    runtimeConfig: { mdc: boolean };\n  }\n}\nexport {};\n',
      'node_modules/@nuxt/schema/package.json': JSON.stringify({
        name: '@nuxt/schema',
        types: './index.d.ts',
      }),
      'node_modules/@nuxt/schema/index.d.ts':
        'export interface RuntimeConfig { [key: string]: unknown }\nexport interface ConfigSchema {\n  runtimeConfig: RuntimeConfig;\n}\n',
    });
    expect(
      diagnostics
        .filter((diagnostic) => diagnostic.code === 2717)
        .map((diagnostic) => AppTypes.isGenerated(diagnostic)),
    ).toEqual([true]);
  });

  it("reads an error in a file Nuxt generated as the app's", async () => {
    const diagnostics = await programDiagnostics({
      '.nuxt/content/components.ts': 'export const f = (mod) => mod;\n',
    });
    expect(
      diagnostics.map((diagnostic) => AppTypes.isGenerated(diagnostic)),
    ).toEqual([true]);
  });

  it("keeps an error of the module's own sources", async () => {
    const diagnostics = await programDiagnostics({
      'src/index.ts': 'export const n: number = "s";\n',
    });
    expect(
      diagnostics.map((diagnostic) => AppTypes.isGenerated(diagnostic)),
    ).toEqual([false]);
  });
});

describe('AppTypes.ambient', () => {
  it('lists the declaration files among the files a tsconfig includes', () => {
    const project = ts.parseJsonConfigFileContent(
      {
        files: ['/m/.nuxt/nuxt.d.ts', '/m/src/index.ts', '/m/src/shims.d.mts'],
      },
      ts.sys,
      '/m',
    );
    expect(AppTypes.ambient(project)).toEqual([
      '/m/.nuxt/nuxt.d.ts',
      '/m/src/shims.d.mts',
    ]);
  });
});
