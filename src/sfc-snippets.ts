import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { transformWithOxc } from 'vite';

import { SassCompiler } from './sass.js';
import { SASS_RE } from './source-files.js';

const TS_MODULE_EXTENSION_PATTERN = /^\.(?:[cm]?ts|tsx)$/u;

/** A file as mkdist's loaders see it. */
export interface LoaderInput {
  readonly extension: string;
  readonly getContents: () => string | Promise<string>;
  /** The file a block came from (`Comp.vue.scss`), so relative `@use` / `@import` resolve. */
  readonly srcPath?: string;
}

/** What a loader returns per output file. */
export interface LoaderOutput {
  readonly contents: string;
  readonly extension: string;
}

/**
 * The parts of a component that are not `<script>`, as `vue-sfc-transformer` hands them to
 * mkdist's `loadFile`, compiled for the module at a root.
 */
export class SfcSnippets {
  /**
   * @param root - The module's directory.
   */
  public constructor(private readonly root: string) {}

  /**
   * Mkdist's `loadFile` as `vue-sfc-transformer` calls it for the parts of an SFC that are not
   * `<script>`: a TypeScript expression of a `<template>` comes back as JavaScript, a
   * `<style lang="scss|sass">` block as CSS compiled with the module's Sass; anything else (plain
   * CSS) is left as written.
   *
   * @returns The `loadFile` function.
   */
  public loader(): (file: LoaderInput) => Promise<LoaderOutput[]> {
    return async (file) => {
      if (SASS_RE.test(file.extension)) {
        const sass = await new SassCompiler(this.root).sass();
        const { css } = sass.compileString(await file.getContents(), {
          syntax: file.extension === '.sass' ? 'indented' : 'scss',
          loadPaths: [path.join(this.root, 'node_modules')],
          ...(file.srcPath ? { url: pathToFileURL(file.srcPath) } : {}),
        });
        return [{ contents: css, extension: '.css' }];
      }
      if (!TS_MODULE_EXTENSION_PATTERN.test(file.extension)) {
        return [];
      }
      const { code } = await transformWithOxc(
        await file.getContents(),
        `snippet${file.extension}`,
        {
          target: 'esnext',
          sourcemap: false,
          tsconfig: { compilerOptions: {} },
        },
      );
      return [{ contents: code, extension: '.mjs' }];
    };
  }
}
