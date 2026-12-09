import nodePath from 'node:path';
import { describe, expect, it } from '@jest/globals';
import ts from 'typescript';

import { TsconfigProjects } from '../src/tsconfig-projects.js';
import { fixture } from './utils/fixture.js';

/** A module whose tsconfig references its own test project and two parts in .nuxt. */
async function referencing(): Promise<string> {
  return fixture(
    {
      'tsconfig.json': JSON.stringify({
        files: [],
        references: [
          { path: './.nuxt/tsconfig.app.json' },
          { path: './.nuxt/tsconfig.node.json' },
          { path: './tsconfig.test.json' },
        ],
      }),
      'tsconfig.test.json': JSON.stringify({ include: ['test'] }),
      '.nuxt/tsconfig.app.json': JSON.stringify({ include: ['../src'] }),
      '.nuxt/tsconfig.node.json': JSON.stringify({
        compilerOptions: { paths: { '#imports': ['./imports'] } },
        include: ['../src/module.ts'],
      }),
      'src/module.ts': '',
      'src/runtime/plugin.ts': '',
      'src/component.vue': '<script setup lang="ts"></script>',
      'test/a.test.ts': '',
    },
    { link: [] },
  );
}

describe('TsconfigProjects.read', () => {
  it("orders the module's own projects first and the app's last", async () => {
    const root = await referencing();
    const projects = await TsconfigProjects.read(ts, root);
    expect(projects.projects.map((project) => project.path)).toEqual([
      nodePath.join(root, 'tsconfig.test.json'),
      nodePath.join(root, '.nuxt/tsconfig.node.json'),
      nodePath.join(root, '.nuxt/tsconfig.app.json'),
    ]);
  });

  it('finds the nearest tsconfig above the module', async () => {
    const root = await referencing();
    const projects = await TsconfigProjects.read(
      ts,
      nodePath.join(root, 'src'),
    );
    expect(projects.root?.path).toBe(nodePath.join(root, 'tsconfig.json'));
  });
});

describe('TsconfigProjects.resolve', () => {
  it.each([
    ['src/module.ts', '.nuxt/tsconfig.node.json'],
    ['src/runtime/plugin.ts', '.nuxt/tsconfig.app.json'],
    ['elsewhere.ts', 'tsconfig.json'],
  ])('compiles %s with %s', async (file, project) => {
    const root = await referencing();
    const projects = await TsconfigProjects.read(ts, root);
    expect(projects.resolve(nodePath.join(root, file))?.path).toBe(
      nodePath.join(root, project),
    );
  });
});

describe('TsconfigProjects.referencedFiles', () => {
  it('lists the files of every referenced project, components included', async () => {
    const root = await referencing();
    const projects = await TsconfigProjects.read(ts, root);
    expect(
      projects
        .referencedFiles()
        .toSorted((a, b) => Number(a > b) - Number(a < b)),
    ).toEqual(
      [
        'src/component.vue',
        'src/module.ts',
        'src/module.ts',
        'src/runtime/plugin.ts',
        'test/a.test.ts',
      ].map((file) => nodePath.join(root, file)),
    );
  });
});

describe('TsconfigProjects.paths', () => {
  it('makes the paths absolute against the tsconfig that sets them', async () => {
    const root = await referencing();
    const project = TsconfigProjects.parse(
      ts,
      nodePath.join(root, '.nuxt/tsconfig.node.json'),
      false,
    );
    expect(TsconfigProjects.paths(project)).toEqual({
      '#imports': [nodePath.join(root, '.nuxt/imports')],
    });
  });
});

describe('TsconfigProjects.restoredPaths', () => {
  it('puts back the paths of the .nuxt tsconfig that its own paths replace', async () => {
    const root = await fixture(
      {
        '.nuxt/tsconfig.json': JSON.stringify({
          compilerOptions: {
            paths: { '#app': ['./app'], '#own': ['./generated'] },
          },
        }),
        'tsconfig.json': JSON.stringify({
          extends: './.nuxt/tsconfig.json',
          compilerOptions: { paths: { '#own': ['./src/own'] } },
        }),
      },
      { link: [] },
    );
    const project = TsconfigProjects.parse(
      ts,
      nodePath.join(root, 'tsconfig.json'),
      false,
    );
    expect(TsconfigProjects.restoredPaths(ts, project)).toEqual({
      '#app': [nodePath.join(root, '.nuxt/app')],
      '#own': [nodePath.join(root, 'src/own')],
    });
  });
});
