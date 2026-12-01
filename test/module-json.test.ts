import { version } from 'vite';
import { describe, expect, it } from '@jest/globals';

import { ModuleJson } from '../src/module-json.js';

const SEMVER_PATTERN = /^\d+\.\d+\.\d+/u;

describe('ModuleJson.builder', () => {
  it('names this plugin and the Vite it built with', async () => {
    expect(await ModuleJson.builder()).toEqual({
      '@mridang/vite-plugin-nuxt-module': expect.stringMatching(SEMVER_PATTERN),
      vite: version,
    });
  });
});

describe('ModuleJson.compose', () => {
  it("fills name and version from the package when the module's meta has none", async () => {
    expect(
      await ModuleJson.compose(
        { configKey: 'x' },
        { name: 'pkg', version: '1.0.0' },
      ),
    ).toMatchObject({ configKey: 'x', name: 'pkg', version: '1.0.0' });
  });

  it("keeps the module's own name and lets extra fields win", async () => {
    expect(
      await ModuleJson.compose(
        { name: 'own' },
        { name: 'pkg', version: '1.0.0' },
        { version: '2.0.0' },
      ),
    ).toMatchObject({ name: 'own', version: '2.0.0' });
  });
});
