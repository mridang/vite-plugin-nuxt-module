import { describe, expect, it } from '@jest/globals';

import { CommonjsPrune } from '../src/commonjs-prune.js';
import { call } from './utils/hooks.js';

/** A chunk of the bundle, as Vite hands it to `generateBundle`, holding only what the prune reads. */
function chunk(
  name: string,
  fileName: string,
  imports: readonly string[] = [],
  isEntry = true,
): [string, unknown] {
  return [
    fileName,
    {
      type: 'chunk',
      name,
      fileName,
      isEntry,
      imports,
      dynamicImports: [],
    },
  ];
}

/** Runs the prune's `generateBundle` for an output of `format` over `bundle`. */
function prune(
  names: readonly string[],
  format: string,
  bundle: Record<string, unknown>,
): string[] {
  const plugin = new CommonjsPrune(() => names).plugin();
  call(plugin.generateBundle, { format }, bundle);
  return Object.keys(bundle);
}

describe('CommonjsPrune.plugin', () => {
  it('keeps the entries it names, with the chunks they import', () => {
    expect(
      prune(
        ['module'],
        'cjs',
        Object.fromEntries([
          chunk('module', 'module.cjs', ['shared.cjs']),
          chunk('index', 'index.cjs'),
          chunk('shared', 'shared.cjs', [], false),
          chunk('orphan', 'orphan.cjs', [], false),
        ]),
      ),
    ).toEqual(['module.cjs', 'shared.cjs']);
  });

  it('keeps an entry another kept entry imports by its stand-in, with its chunks', () => {
    expect(
      prune(
        ['vite'],
        'cjs',
        Object.fromEntries([
          chunk('vite', 'vite.cjs', ['nuxt-module-entry:unplugin']),
          chunk('unplugin', 'unplugin.cjs', ['shared.cjs']),
          chunk('shared', 'shared.cjs', [], false),
          chunk('module', 'module.cjs'),
        ]),
      ),
    ).toEqual(['vite.cjs', 'unplugin.cjs', 'shared.cjs']);
  });

  it('keeps an entry whose imports name a module outside the bundle', () => {
    expect(
      prune(
        ['module'],
        'cjs',
        Object.fromEntries([chunk('module', 'module.cjs', ['external-dep'])]),
      ),
    ).toEqual(['module.cjs']);
  });

  it('leaves an output of another format alone', () => {
    expect(
      prune(
        ['module'],
        'es',
        Object.fromEntries([
          chunk('module', 'module.mjs'),
          chunk('index', 'index.mjs'),
        ]),
      ),
    ).toEqual(['module.mjs', 'index.mjs']);
  });
});
