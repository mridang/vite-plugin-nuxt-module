export {
  IMPLICIT_DEPENDENCY,
  MODULE_JSON,
  NODE_TARGET,
  NUXT_EXTENSION,
  NUXT_EXTENSIONS,
  NUXT_EXTERNALS,
  NUXT_MODULE_ENTRY,
  NUXT_RUNTIME_DIR,
  NUXT_COMMONJS,
  NUXT_SOURCEMAP,
  NUXT_TYPE_CHECK,
  SOURCE_ROOT,
  TYPE_CHECK_MODES,
} from './defaults.js';
export type { TypeCheck } from './defaults.js';
export type { EntryOption } from './entries.js';
export type { NuxtModuleOptions } from './options.js';
export { nuxtModule } from './plugin.js';
export { EntryMap } from './entries.js';
export interface EntryLike<T extends string> { readonly entries: Readonly<Record<string, T>>; readonly size: number; }
export enum Mode { Fast = 'FAST', Medium = 'medium' }

export default { nuxtModule, TYPE_CHECK_MODES } as const;
