# Vite Plugin - Nuxt Module

A Vite plugin that builds a [Nuxt module](https://nuxt.com/docs/guide/going-further/modules) the
way `nuxt-module-build build` (`@nuxt/module-builder`) does, from the module's own Vite config.

### Why?

Nuxt's own `nuxt-module-build` (`@nuxt/module-builder`) builds a module with `unbuild`. When the rest of
a project already builds with Vite, the module becomes the one package with a different toolchain, a
different config file and a different plugin set. This plugin builds the module from the same Vite
config as everything else, and writes the files module-builder does: the bundled module, the
`runtime/` folder transpiled file by file, `module.json` and `types.d.mts`.

## Installation

Install using NPM with the following command:

```sh
npm install --save-dev @mridang/vite-plugin-nuxt-module
```

## Usage

Add the plugin to the module's Vite config:

```ts
// vite.config.ts
import nuxtModule from '@mridang/vite-plugin-nuxt-module';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [nuxtModule({ entry: { server: 'src/server.ts' } })],
});
```

`vite build` then writes, into `dist/`:

| File                         | What it is                                                                                                                                                                                                              |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `module.mjs`, `module.d.mts` | The module (`src/module.ts`), bundled, with its declarations bundled too.                                                                                                                                               |
| `<name>.mjs`, `<name>.d.mts` | One per extra `entry`, bundled the same way. Code they share goes to `shared/<package>.[hash].mjs`, a lazily imported module to `chunks/`, as unbuild names them. An entry another entry imports stays in its own file. |
| `<name>.cjs`, `<name>.d.cts` | With `commonjs`, a CommonJS copy of each bundled entry (only those `exports` gives a `require` target, when it gives any), and its declaration.                                                                         |
| `runtime/**`                 | The runtime directory (`src/runtime`), **file by file**: the consuming Nuxt app compiles it, so it is never bundled.                                                                                                    |
| `module.json`                | What the module's `getMeta()` returns, plus the package name and version, and what built it.                                                                                                                            |
| `types.d.mts`                | The type entry (`ModuleOptions`, the hook and runtime config shims, a line re-exporting the values and one the types), always, as module-builder writes it (`types.d.ts` for `.js`).                                    |

The options are described [below](#options).

## Requirements

- Vite 8 or newer (it builds with Rolldown), Node 22 or newer.
- TypeScript, for the declarations and the runtime's transpile settings.

Everything else is loaded from the module being built, so each version is the one it declares, and
each is needed only for the feature that uses it:

| Tool                        | Needed for                                                                                                        |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `nuxt` (its `@nuxt/cli`)    | `prepare: true` and `nuxt-module-prepare`                                                                         |
| `@nuxt/kit`, `@nuxt/schema` | Typing `defineNuxtModule()`; the module imports `@nuxt/kit` itself                                                |
| `vue-tsc`                   | Declarations for `.vue` files in the runtime                                                                      |
| `vue-sfc-transformer`       | `.vue` files in the runtime: strips their TypeScript. Falls back to the copy `@nuxt/module-builder` brings.       |
| `sass` or `sass-embedded`   | Sass in the runtime (`.scss` / `.sass` files, `<style lang="scss">`), compiled so the consuming app needs no Sass |

They are optional peer dependencies of this package.

## What it does

- **Bundles the module for Node.** Declared dependencies and peer dependencies, the Nuxt packages
  (`#imports`, `@nuxt/*`, `nuxt`, `h3`, `nitropack`, `vue`) and Node's built-ins stay external.
  A package that ends up inlined without being a dependency fails the build
  (`NUXT_IMPLICIT_DEPENDENCY`); list it in `bundle` to inline it on purpose.
- **Keeps doc comments as module-builder 2 does.** Bundled entries keep JSDoc, legal comments and
  pure annotations. An entry's declaration keeps the doc comment at the top of its source (a
  `/** ... @module */` block), also when the entry only re-exports another package.
- **Fails on any warning.** Rolldown's, Vite's and the plugins' warnings are errors, except the codes
  in `allowWarnings`. Nothing is written after a failed build.
- **Transpiles the runtime like `mkdist`.** Scripts are compiled with the module's tsconfig (so
  `useDefineForClassFields`, JSX and the like apply), their relative imports get explicit
  extensions, `.vue` files lose their TypeScript and their Sass, Sass files become `.css`
  (`_partials` are skipped), hand-written `.d.ts` files ship as written, and everything else is
  copied. Tests and stories (`*.test.*`, `*.spec.*`, `__tests__`, `*.stories.*`) are left out.
- **Ships what the runtime imports from outside it.** A script the runtime imports from elsewhere in
  `sourceRoot` (`../../utils/headers`), directly or through another, is transpiled the same way and
  written with its declaration at its path in `sourceRoot` (`utils/headers.mjs`,
  `utils/headers.d.mts`), and the runtime's import points at it, as `nuxt-module-build` does. A
  source reached only for its types is left to the declaration bundler when a bundled entry
  re-exports all of it (content's `export type * from './types'`): the bundled declaration inlines
  it, as module-builder's does, and the declarations importing it point at the entry
  (`../../module.mjs`). An import of `src/types.ts` points at the types entry, which takes its
  place. Any other such source (`../types/headers`) gets its declaration alone
  (`types/headers.d.mts`), so no shipped declaration imports one that is not shipped. A script
  outside `sourceRoot` fails the build.
- **Declares the runtime.** Every script and `.vue` file gets a `.d.ts`, emitted in process with
  the module's tsconfig. A declaration TypeScript cannot emit fails the build, and so does an import
  it cannot resolve (it would turn into `any`). `#app` becomes `nuxt/app`, which any resolver finds.
  A type Nuxt's generated types make global (h3's `EventHandler` for Nitro's auto-imports) is
  written as its package's (`import("h3").EventHandler`), as a consumer reads it.
- **Keeps the module and the runtime wired.** A bundled entry importing a runtime file keeps it a
  relative import of the file built per file, in the JS and in the declarations; a runtime file
  importing a bundled entry (`../../shared`) points at that entry's output.
- **Type-checks the module.** The module's sources are checked before its declarations are written,
  and the written declarations are checked again as a consumer reads them. See
  [Type checking](#type-checking) for how to relax it.
- **Writes `module.json` and `types.d.mts`.** The module is imported once built to read `getMeta()`.
  The types entry is written last, whatever the manifest names, and replaces a source of the module
  that would otherwise be written at its path (`src/types.ts`).

### The module's tsconfig

A module's tsconfig usually extends or references what `nuxi prepare` writes into `.nuxt`. The
build never guesses around a missing file: it fails and says to run `nuxi prepare` (the usual
`dev:prepare` script). If you set `prepare: true`, the build runs the prepare first, in a child
process, the way `nuxt-module-build prepare` does. The plugin reads the root `tsconfig.json` to
pick one of two layouts:

- If the root `tsconfig.json` has a non-empty `references` list, the module uses the layout of
  `@nuxt/module-builder` 2. The build prepares it as `nuxt-module-build prepare` 2 does. Nuxt loads
  `src/module.ts` from source, and the build writes `.nuxt/tsconfig.{node,app,server,shared}.json`,
  `.nuxt/nuxt.module.d.ts`, and the `.nuxt/module-builder` declarations of the module and its
  subpath exports. The written `.nuxt` matches module-builder 2 byte for byte, apart from absolute
  paths.
- Otherwise, the module uses the layout of `@nuxt/module-builder` 1, and the build prepares it as
  `nuxt-module-build prepare` 1 does. While the prepare runs, a stub stands in for the built
  module (`dist/module.mjs` loading `src/module.ts` through `jiti`, as `nuxt-module-build build
--stub` writes). A repository whose `.nuxtrc` lists the module by its own name therefore prepares
  before its first build.

#### Preparing without a build: `nuxt-module-prepare`

The package has a command that does what `prepare: true` does before the build, and nothing else.
It writes `.nuxt`, builds nothing, writes no `dist` and, in the version 2 layout, stubs nothing. Use
it as the `dev:prepare` script of the module, so that lint, typecheck and test can read `.nuxt`
without a build that rewrites it in parallel:

```json
{ "scripts": { "dev:prepare": "nuxt-module-prepare" } }
```

The command reads the project's Vite config the way `vite build` does, finds its `nuxtModule()`
plugin and prepares with that plugin's options (root, tsconfig, entries, layout of version 1 or 2).
It prepares whether or not the plugin sets `prepare`, so `prepare: true` and the command write the
same files. `nuxt-module-prepare [root] [--config <file>]` takes the module's directory (default:
the current directory) and a Vite config file. It exits with a non-zero code and a message when
there is no Vite config, no `nuxtModule()` plugin in it, or the prepare fails.

You can run the command again at any time. A file that the prepare writes with the text it already
had keeps its modification time, whether the prepare ran through the command or through
`prepare: true`. One file always changes: Nuxt puts a new random build id into
`.nuxt/tsconfig.node.json` on every run. For that reason, run the command before the tasks that
read `.nuxt`, not beside them.

A tsconfig that extends another directory's `.nuxt` (a playground, say) gets that directory prepared too, without the module, because the module's own prepare writes only its root's. `@nuxt/schema`, where `defineNuxtModule()`'s type comes from,
is mapped for the declaration step through the module's `@nuxt/kit`, as Nuxt's generated tsconfig does.

A tsconfig with `references` (Nuxt 4's, which has `files: []` and references
`.nuxt/tsconfig.{app,server,shared,node}.json`) is followed the way TypeScript's language service
follows it: each file is typed, declared and checked with the first project that includes it (the
module with `tsconfig.node.json`, `runtime/app` with `tsconfig.app.json`, `runtime/server` with
`tsconfig.server.json`), and a file no project includes with the tsconfig itself.

## Options

`nuxtModule(options)` returns a list of Vite plugins that apply to `vite build`. Every default is a
named constant, exported from the package.

| Option           | Default                                   | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ---------------- | ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `module`         | `src/module.ts` (`NUXT_MODULE_ENTRY`)     | The module file. The build fails when it does not exist.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `entry`          | none                                      | Further bundled entries (`{ server: "src/server.ts" }`, or a list named after its files). None may lie in `runtimeDir`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `runtimeDir`     | `src/runtime` (`NUXT_RUNTIME_DIR`)        | The runtime directory, when it exists. `false` for a module without one. A directory given and missing fails the build.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `runtimeExclude` | `[]`                                      | Globs (relative to `runtimeDir`) of files to leave out, on top of tests and stories.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `sourceRoot`     | `src` (`SOURCE_ROOT`)                     | The directory holding the sources: a source the runtime imports from outside `runtimeDir` is written at its path relative to it, and a self-import of the package maps into it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `transpileDirs`  | `[]`                                      | Further directories under `sourceRoot`, built file by file like the runtime into `<outDir>` at their path relative to the source root, with their declarations: what `@nuxt/module-builder`'s extra `mkdist` entries build (`src/features` → `dist/features`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `extension`      | `.mjs` (`NUXT_EXTENSION`)                 | `.mjs` or `.js` (`.js` only in a `"type": "module"` package). Declarations follow: `.d.mts` or `.d.ts`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `tsconfig`       | `tsconfig.lib.json`, else `tsconfig.json` | The tsconfig the module is typed and transpiled with, else the nearest `tsconfig.json` above the project.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `external`       | `[]`                                      | Specifiers to keep external, on top of the dependencies, the Nuxt packages (`NUXT_EXTERNALS`) and the Node built-ins.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `bundle`         | `[]`                                      | Packages to inline on purpose: declared dependencies, or packages that would fail the build as implicitly bundled.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `target`         | `node20` (`NODE_TARGET`)                  | The build target. Vite's `build.target` wins when it is set.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `sourcemap`      | off (`NUXT_SOURCEMAP`)                    | Source maps for the JS and the declarations. Vite's `build.sourcemap` is the fallback.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `dts`            | `{}`                                      | `false` writes no declarations. `{ compatible: true }` also writes each entry's `.d.mts` as `.d.ts`, for `node10` resolution: what unbuild's `declaration: true` (or `"compatible"`) in a `build.config.ts` asks module-builder for, whose own default writes only `.d.mts`. `{ eager: true }` resolves every declaration up front (rolldown-plugin-dts `eager`), for declarations that reach types through module augmentation or re-exported namespaces.                                                                                                                                                                                                                                                                                                                                |
| `commonjs`       | off (`NUXT_COMMONJS`)                     | Also write each bundled entry as CommonJS: `<name>.cjs` and `<name>.d.cts`. When the package's `exports` gives some entries a `require` target, only those entries get a CommonJS copy; when it gives none, every entry does. No other CommonJS files are written. It exports as module-builder's does: a module with only a default export is `module.exports`, and one that mixes default and named exports has all of them on `exports` (its `MIXED_EXPORTS` warning is tolerated). The `.d.cts` declares the default export as `export =` when it is the entry's only value export, as its `module.exports`; any types the entry also exports sit on a namespace merged with it. Next to other value exports it keeps `export default`, as the CommonJS build sets `exports.default`. |
| `moduleMeta`     | none                                      | Fields merged into `module.json`, after what `getMeta()` returns.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `prepare`        | `false`                                   | Run `nuxi prepare` first (the `nuxt-module-prepare` command does just that, with no build), as `nuxt-module-build prepare` 2 does when the root `tsconfig.json` has `references`, else as version 1 does, with a stub standing in for the built module (see [The module's tsconfig](#the-modules-tsconfig)).                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `allowWarnings`  | `[]`                                      | Warning codes to tolerate (for example `NUXT_IMPLICIT_DEPENDENCY`, exported as `IMPLICIT_DEPENDENCY`). `commonjs` adds `MIXED_EXPORTS`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `typeCheck`      | `strict` (`NUXT_TYPE_CHECK`)              | How the module is type-checked: `strict` fails the build on a type error, `warn` reports it and builds on, `off` skips the checks. See [Type checking](#type-checking).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

Vite's own settings apply where they are set: `build.outDir` (default `dist`), `build.emptyOutDir`
(default on), `build.minify` (default off), `build.target` and `build.sourcemap`, and `root`.

## Type checking

With `typeCheck: "strict"`, the default, three checks fail the build:

- **what the module ships**: its bundled entries and its runtime files (scripts, declarations and
  `.vue` files), and everything they import, checked with the module's tsconfig the way `tsc -p`
  checks it, before any declaration is written. Files the tsconfig includes that nothing shipped
  imports (tests, a playground, docs) are not checked;
- **the written declarations** (the bundled entries' and the runtime files they reach), checked as a
  consumer reads them, without `skipLibCheck`, so a declaration that names a type it never declares
  fails here instead of turning into `any` in the consuming app, and every declaration written file
  by file (the runtime's and the sources' it imports) is checked for relative imports of files the
  output does not hold;
- **a runtime import TypeScript cannot resolve** (`#imports` before `nuxi prepare`), whose types the
  runtime's declarations would lose.

Some types exist only in the app that installs the module. The checks take them as the app
supplies them, by these rules:

- **The ambient declarations the tsconfig includes count as the app's.** Both checks read every
  `.d.ts` file the tsconfig includes: the module's own shims, and the types `nuxi prepare` writes
  into `.nuxt` (`#app`, `#imports`, `@nuxt/schema`'s config and the augmentations Nuxt generates,
  such as `vue-router`'s typed routes). A declaration that names such a type, like i18n's
  `RouteMapI18n`, is checked the way the app reads it. Prepare the module first (`prepare: true`, or
  `nuxi prepare` in `dev:prepare`) so they exist.
- **`#build/*` templates are the app's.** Nuxt generates them per app, so no module build can
  resolve them; an import of one is not an error.
- **What Nuxt generates into `.nuxt` is the app's.** An error inside a file there is not the
  module's, and neither is a property the module declares that conflicts only with the copy Nuxt
  generated from the module's own config (the schema and runtime config types), or with
  `@nuxt/schema`'s own `ConfigSchema` that a module augments to type its config (mdc's
  `runtimeConfig`): Nuxt reconciles those per app.
- **A self-import is the package's own sources.** An import of the package's own name
  (`@nuxt/image`, `@nuxtjs/mdc/config`) maps to the source file the matching `exports` subpath is
  built from, whether `exports` names its types or only its JavaScript (the declaration TypeScript
  looks for next to `./dist/module.mjs` is `./dist/module.d.mts`). An import of an entry's own build output
  through an alias (content's `~/dist/module.mjs`) is typed by that entry's source too, since the
  check runs before the entry's declaration exists.
- **`.vue` files are read through `vue-tsc`.** When the module ships `.vue` files, the source check
  runs on `vue-tsc`'s program, so a `.ts` file's import of a component resolves.

`@nuxt/module-builder` runs none of these: it emits declarations and ships whatever comes out. A
module that builds with it can still fail here on a real type error in what it ships. For such a
module, relax the check rather than turn declarations off:

```ts
nuxtModule({ typeCheck: 'warn' });
```

`warn` runs the same checks and prints their errors as warnings (they do not fail the build, unlike
every other warning); `off` skips them. The declarations are written in both, as with `strict`.
Keep `strict` when the module can pass it: it is what catches a declaration that is wrong for
every consumer.

## Extra build steps

There is no `build.config.ts` and no hook option: a step module-builder ran around the build (a
`rollup:done` hook, a script chained after `nuxt-module-build build`) is an ordinary Vite plugin in
the module's own Vite config, listed after `nuxtModule()`. Its `closeBundle` runs once the bundle is
written, with Vite's own tools at hand. color-mode, for example, minifies a script it inlines into
the page, which its `prepack` did with `esbuild --minify`. The script is a template whose
`<%= options.x %>` strings are filled in later, so it is minified without `compress`, which would
treat each such string as the constant it is at build time and drop the checks on it:

```ts
// vite.config.ts
import { readFile, writeFile } from 'node:fs/promises';
import nuxtModule from '@mridang/vite-plugin-nuxt-module';
import { defineConfig, minifySync } from 'vite';
import type { Plugin } from 'vite';

const minifiedScript: Plugin = {
  name: 'minified-script',
  apply: 'build',
  async closeBundle() {
    const code = await readFile('src/script.js', 'utf8');
    const { code: minified } = minifySync('script.js', code, {
      compress: false,
    });
    await writeFile('dist/script.min.js', minified);
  },
};

export default defineConfig({
  plugins: [nuxtModule({ prepare: true }), minifiedScript],
});
```

The conformance suite builds color-mode this way. A step that should run before the build uses
`buildStart` instead, and one that only changes code uses the usual `transform` hooks.

## Differences from `@nuxt/module-builder`

- It is a Vite plugin, so the module's Vite config is the one place a build is configured, and
  anything else Vite offers (other plugins, `define`, `resolve`) works in it, extra build steps
  included (see [Extra build steps](#extra-build-steps)).
- Warnings are errors, as is a package bundled without being a dependency.
- The module is type-checked, strictly by default (see [Type checking](#type-checking)).
- A missing `.nuxt/tsconfig.json` fails with a message instead of building with other options.
- The runtime is transpiled with Oxc rather than esbuild: the code is the same, but its formatting
  is Oxc's (comments kept, indentation as written).
- A `.d.cts` that declares its default export as `export =` declares the entry's type exports on a
  namespace merged with the default, where module-builder writes `export type` beside `export =`,
  which TypeScript rejects (TS2309). Next to other value exports it keeps `export default`, as the
  CommonJS build sets `exports.default`, where module-builder writes `export =`. An entry that
  exports a type it imports keeps `export default`, as module-builder writes it: a namespace that
  re-exports an import counts as a value and redeclares the default (TS2451).
- An inferred import type can name a package's root where module-builder names a subpath
  (`import("nitropack")` for `import("nitropack/types")`, `import("@nuxt/schema")` for
  `import("nuxt/schema")`): TypeScript picks the specifier, and the plugin keeps its choice.
- An inferred union lists its members in the order TypeScript created them, which can differ from
  module-builder's order for the same members, and an inferred `Promise<never>` can come out as
  `Promise<any>`. Both are the compiler's output, not spelling the plugin writes.
- A declaration's import of a directory is written with its index (`import("../index.js")` for
  `import("..")`), since the plugin writes explicit extensions. Relative imports of `.vue` files and
  of source files outside the runtime are spelt as module-builder spells them (`X.vue.js`, `types.js`).
- There is no `--stub` command. `nuxt-module-prepare` is the `prepare` command: it writes the `.nuxt` that `prepare: true` writes before the build, and stubs the module while it prepares only when the module uses the version 1 layout. There is no
  `build.config.ts`; the extra `mkdist` entries module-builder builds (content's `src/features/`) are the `transpileDirs` option.
  `vite build --watch` rebuilds everything on a change.

## How the build runs

`nuxtModule()` returns seven Vite plugins, built by one `NuxtModuleBuild` (`src/plugin.ts`) that shares
the resolved options between them. They apply to `vite build` only.

1. **`nuxt-module:warnings`** (`LoggedWarnings`) records every warning Vite logs and fails the build on
   it, once the config has resolved and again once the bundle is written. It also carries the build's
   `BuildOutcome`, which the steps below read so that a failed build leaves nothing behind.
2. **`nuxt-module:config`** (`enforce: "pre"`) resolves the options against the project's Vite config
   (`OptionsResolver`), runs `nuxi prepare` when asked (`ModulePreparation`), checks the tsconfig chain
   (`TsconfigChain`), and returns the Vite config (`ViteConfig`): an SSR build with the module and the
   extra entries as library entries, ES output named `<name><extension>`, shared chunks in `shared/`,
   and the externals (`ModuleExternals`), with warnings as errors (`WarningPolicy`).
3. **`nuxt-module:runtime-externals`** (`RuntimeExternals`) turns an import of a runtime file into an
   external with a stand-in specifier, and renders it relative to the importing chunk once the chunk is
   written (`RuntimeSpecifiers`).
4. **`nuxt-module:entry-externals`** (`EntryExternals`) turns an import of an entry's module into an
   external with a stand-in specifier, rendered as the path to that entry's file once the chunk is
   written, so the entry's code stays in its own file as Rollup keeps it (and its `import.meta.url`
   names the output directory, not `shared/`). The declaration bundle does the same, so a
   declaration imports another entry's types from that entry's declaration.
5. **`nuxt-module:implicit-dependencies`** (`ImplicitDependencies`) warns for each package inlined into
   the bundle that the module does not depend on.
6. **`nuxt-module:no-build-paths`** (`BuildPathGuard`) fails the build when an emitted file names the
   build machine's path.
7. **`nuxt-module:runtime`** writes `runtime/` after the bundle (`RuntimeBuild`): each file is
   transpiled (`ScriptTranspiler`), rewritten (`SpecifierRewriter`), compiled (`SassCompiler`,
   `SfcTransformer`) or copied, the sources it imports from outside it are written next to the entries
   (`OutsideSources`), then its declarations are emitted (`RuntimeDeclarations`).
8. **`nuxt-module:outputs`** writes the bundled declarations (`BundledDeclarations`, with
   `rolldown-plugin-dts` configured as `tsdown` configures it, so each entry's imports keep
   module-builder 2's order), `module.json` (`ModuleJson`) and `types.d.mts` (`TypesEntry`).

Steps 7 and 8 run in `closeBundle` (`AfterBuildStep`), in plugin order, and only when the build
succeeded.

### Where the code is

Every concern is a class in a file of its own under `src/`, named after it.

| Path                                                                                                                    | Concern                                                                                       |
| ----------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `src/defaults.ts`                                                                                                       | Every default, as a named constant                                                            |
| `src/options.ts`, `src/resolved-options.ts`                                                                             | The options, their validation and defaults                                                    |
| `src/plugin.ts`, `src/vite-config.ts`                                                                                   | `nuxtModule()` and the Vite config it adds                                                    |
| `src/externals.ts`, `src/matchers.ts`, `src/entries.ts`                                                                 | What stays external, and the bundled entries                                                  |
| `src/build-outcome.ts`, `src/warning-policy.ts`, `src/logged-warnings.ts`, `src/after-build.ts`                         | The warnings-as-errors policy and the steps that run after the bundle                         |
| `src/tsconfig.ts`, `src/nuxt-tsconfig.ts`                                                                               | The tsconfig, its chain, and the message when `.nuxt/tsconfig.json` is missing                |
| `src/prepare.ts`, `src/prepare-script.ts`, `src/module-stub.ts`                                                         | `nuxi prepare` in a child process, and the stub of version 1                                  |
| `src/cli.ts`, `src/prepare-command.ts`, `src/unchanged-files.ts`                                                        | `nuxt-module-prepare`, and the modification times a repeated prepare keeps                    |
| `src/root-tsconfig.ts`, `src/tsconfig-projects.ts`, `src/prepared-types.ts`                                             | The layout of version 2, and the tsconfigs its prepare writes                                 |
| `src/self-paths.ts`, `src/source-types.ts`, `src/ambient-declarations.ts`                                               | The paths, types and ambient declarations the version 2 prepare adds to `.nuxt`               |
| `src/module-declarations.ts`, `src/restored-imports.ts`                                                                 | The `.nuxt/module-builder` declarations                                                       |
| `src/module-code.ts`, `src/module-specifiers.ts`                                                                        | Reading the module's files and their import specifiers                                        |
| `src/runtime-*.ts`, `src/specifier-*.ts`, `src/source-files.ts`, `src/vue-sfc.ts`, `src/sfc-snippets.ts`, `src/sass.ts` | The per-file runtime                                                                          |
| `src/declarations/`, `src/declaration-emit.ts`, `src/hoisted-types.ts`                                                  | Bundling and emitting declarations, and the type checks                                       |
| `src/module-outputs.ts`, `src/module-json.ts`, `src/types-entry.ts`, `src/declaration-exports.ts`                       | The steps after the bundle                                                                    |
| `src/resolve.ts`, `src/exports-map.ts`, `src/package-json.ts`                                                           | Reading manifests and loading tools (TypeScript, Sass, `vue-tsc`) from the module being built |

## Conformance

`npm run test:conformance` builds thirteen published Nuxt modules (color-mode, i18n, image, icon,
supabase, fonts, mdc, content, nuxt-security, element-plus, turnstile, html-validator, ionic), each
cloned at a pinned release tag, once with its own `@nuxt/module-builder` and once with this plugin,
and compares the two. Per module it records whether the plugin builds it with `typeCheck: "strict"`,
whether both builds write the same files, the same `module.json` (apart from `builder`), the same
runtime files (apart from formatting), the same exports and declared types for every bundled entry
and the types entry, and whether a Nuxt app with the plugin's build installed builds and answers its
routes as it does with module-builder's. The modules, their options and their apps are in
`test/conformance/`; `CONFORMANCE_MODULES=i18n,icon` runs a subset, and each report and log is
written to `.out/conformance/`.

`test/conformance/expectations.json` records which checks each module passes. A run fails only when
a recorded check no longer passes, so the suite guards against regressions while the plugin moves
towards full parity; a change that makes a check pass raises its expectation. CI runs every module
on each pull request.

## Contributing

If you have suggestions for how this plugin could be improved, or
want to report a bug, open an issue - we'd love all and any
contributions.

## License

Apache License 2.0 © 2026 Mridang Agarwalla
