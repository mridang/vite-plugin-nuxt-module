import { fileURLToPath } from 'node:url';
import { includeIgnoreFile } from '@eslint/compat';
import mridangPlugin from '@mridang/eslint-defaults';

export default [
  includeIgnoreFile(fileURLToPath(new URL('.gitignore', import.meta.url))),
  { ignores: ['test/contract/fixtures/**', 'test/conformance/apps/**'] },
  ...mridangPlugin.configs.recommended,
  {
    // `bin` names the built file (dist/cli.js), which the rule does not map back to its source.
    files: ['src/cli.ts'],
    rules: { 'n/hashbang': 'off' },
  },
];
