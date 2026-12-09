/**
 * The scripts `ModulePreparation` runs `nuxi prepare` with, each in a child process through
 * `@nuxt/cli`'s `runCommand`, so Nuxt's globals and open handles never reach the build. They read
 * their input from `NUXT_MODULE_PREPARE` (JSON). The hooks they hand Nuxt are functions, so they
 * are written here rather than passed in.
 */

/**
 * `nuxt-module-build prepare` of `@nuxt/module-builder` 1: the overrides, the module, and a hook
 * that writes every app template, so the module's playground types (`.nuxt/tsconfig.json`, `#app`,
 * `#imports`, `#build/*`) exist before the module is built.
 */
export const LEGACY_PREPARE_SCRIPT = `
const o = JSON.parse(process.env.NUXT_MODULE_PREPARE);
const { runCommand } = await import(o.cli);
await runCommand("prepare", [o.root], {
  overrides: {
    ...o.overrides,
    modules: [
      ...(o.module ? [o.module] : []),
      (_options, nuxt) => {
        nuxt.hooks.hook("app:templates", (app) => {
          for (const template of app.templates) template.write = true;
        });
      },
    ],
  },
});
process.exit(0);
`;

/**
 * `nuxt-module-build prepare` of `@nuxt/module-builder` 2.0.0-alpha.2, the part that runs inside
 * Nuxt: it installs the module from its sources (in place of any entry that names its package),
 * writes every app template, and shapes the tsconfig parts Nuxt generates (`tsconfig.app.json`,
 * `tsconfig.node.json`, `tsconfig.server.json`, `tsconfig.shared.json`) so each types module code
 * as an app that installs the module sees it. It writes `{ perContext }` to `o.result`: whether
 * Nuxt generated per-context parts at all.
 */
export const PREPARE_SCRIPT = String.raw`
const o = JSON.parse(process.env.NUXT_MODULE_PREPARE);
const path = await import("node:path");
const { writeFile } = await import("node:fs/promises");
const { runCommand } = await import(o.cli);
const { dirname, join, relative, resolve, isAbsolute } = path;
const BUILD_DECLARATION_RE = /^declare module "#build\/(.+)";$/;
const isInside = (dir, file) => {
  const subpath = relative(dir, file);
  return subpath !== ".." && !subpath.startsWith("../") && !isAbsolute(subpath);
};
const loaded = o.jiti
  ? await (await import(o.jiti)).createJiti(o.cwd + "/", { interopDefault: true }).import(o.entryPath)
  : await import(o.entryUrl);
const nuxtModule = loaded.default ?? loaded;
const useNuxt = o.name && o.kit ? (await import(o.kit)).useNuxt : undefined;
const { cwd, name, entryPath, runtimeDirs, ownPaths, ownTypes, sourceTypesDir, nodeAppEntry, ambient, rootExclude, rootReferences, compilerOptions } = o;
let perContext = false;
const isOwnTypes = (reference) => "types" in reference && (reference.types === name || reference.types === entryPath);
const withRootOptions = (options = {}) => ({
  ...options,
  ...compilerOptions,
  ...(compilerOptions.types !== undefined && { types: [...new Set([...(options.types ?? []), ...compilerOptions.types])] }),
});
const withTsExtensions = (options) =>
  options.allowImportingTsExtensions === undefined && (options.noEmit || options.emitDeclarationOnly)
    ? { ...options, allowImportingTsExtensions: true }
    : options;
const replaceEntries = (modules) => {
  for (let index = (modules?.length ?? 0) - 1; index >= 0; index--) {
    const entry = modules[index];
    if ((Array.isArray(entry) ? entry[0] : entry) !== name) continue;
    if (Array.isArray(entry) && entry[1]) modules[index] = [nuxtModule, entry[1]];
    else modules.splice(index, 1);
  }
};
await runCommand("prepare", [cwd], {
  overrides: {
    buildDir: resolve(cwd, ".nuxt"),
    typesDir: resolve(cwd, ".nuxt"),
    compatibilityDate: o.compatibilityDate,
    hooks: {
      "modules:before": () => {
        const options = useNuxt?.().options;
        for (const modules of options ? [options.modules, ...options._layers.map((layer) => layer.config.modules)] : []) replaceEntries(modules);
      },
    },
    typescript: { builder: "shared", tsConfig: { exclude: rootExclude ?? [] } },
    nitro: { typescript: { tsConfig: { ...(ambient.globals.length && { files: ambient.globals }), compilerOptions: withRootOptions() } } },
    imports: { autoImport: false },
    modules: [
      nuxtModule,
      function (_options, nuxt) {
        const installed = nuxt.options._installedModules.find((m) => m.module === nuxtModule);
        if (installed) installed.entryPath = entryPath;
        const index = nuxt.options.modules.indexOf(nuxtModule);
        if (index !== -1) nuxt.options.modules[index] = entryPath;
        nuxt.hooks.hook("app:templates", (app) => {
          const virtual = new Set(app.templates.filter((template) => !template.write).map((template) => template.filename));
          for (const template of app.templates) template.write = true;
          const buildTypes = app.templates.find((template) => template.filename === "types/build.d.ts");
          const getContents = buildTypes?.getContents;
          if (buildTypes && getContents) buildTypes.getContents = async (data) => {
            const written = new Set(data.app.templates.map((template) => template.filename));
            const resolves = (file) => ["", ".ts", ".tsx", ".d.ts", ".js", ".jsx"].some((extension) => written.has(file + extension));
            return (await getContents({
              ...data,
              app: { ...data.app, templates: data.app.templates.map((template) => virtual.has(template.filename) ? { ...template, write: false } : template) },
            })).split("\n").filter((line) => !resolves(line.match(BUILD_DECLARATION_RE)?.[1] ?? "")).join("\n");
          };
        });
        const entryDist = dirname(entryPath) === cwd ? undefined : join(relative(nuxt.options.buildDir, dirname(entryPath)), "dist");
        const outsideEntryDist = (pattern) => entryDist === undefined || (pattern !== entryDist && !pattern.startsWith(entryDist + "/"));
        nuxt.hooks.hook("prepare:types", ({ nodeTsConfig }) => {
          perContext = nodeTsConfig !== undefined;
        });
        nuxt.hooks.hook("nitro:init", (nitro) => {
          nitro.hooks.hook("types:extend", ({ tsConfig }) => {
            if (tsConfig) {
              tsConfig.include &&= tsConfig.include.filter(outsideEntryDist);
              tsConfig.exclude &&= tsConfig.exclude.filter(outsideEntryDist);
            }
            if (tsConfig && perContext) tsConfig.compilerOptions = withTsExtensions({ ...tsConfig.compilerOptions, paths: { ...tsConfig.compilerOptions?.paths, ...ownPaths } });
          });
        });
        nuxt.hooks.hook("modules:done", () => {
          nuxt.hooks.hook("prepare:types", ({ references, nodeReferences = [], tsConfig, nodeTsConfig, serverTsConfig, sharedTsConfig }) => {
            if (!nodeTsConfig) return;
            const rootGlobs = new Set([cwd, nuxt.options.workspaceDir].flatMap((dir) => {
              const root = relative(nuxt.options.buildDir, dir) || ".";
              return [join(root, "**/*"), join(root, "**/*.vue")];
            }));
            tsConfig.include = [...(tsConfig.include ?? []).filter((pattern) => !rootGlobs.has(pattern)), ...runtimeDirs.filter((dir) => !dir.startsWith(runtimeDirs[0] + "/"))];
            tsConfig.exclude = [...(tsConfig.exclude ?? []), resolve(cwd, "**/nuxt.config.*")];
            for (const context of [tsConfig, nodeTsConfig, serverTsConfig, sharedTsConfig].filter((context) => context !== undefined)) {
              context.include &&= context.include.filter(outsideEntryDist);
              context.exclude &&= context.exclude.filter(outsideEntryDist);
              context.compilerOptions = withTsExtensions(withRootOptions(context.compilerOptions));
              if (ambient.globals.length) context.files = [...(context.files ?? []), ...ambient.globals];
            }
            for (const list of [references, nodeReferences]) list.push(...ambient.augmentations.map((file) => ({ path: file })));
            const appEntry = join(nuxt.options.buildDir, "nuxt.d.ts");
            const appDeclarations = (tsConfig.include ?? [])
              .filter((pattern) => isInside(nuxt.options.buildDir, resolve(nuxt.options.buildDir, pattern)))
              .map((pattern) => rootReferences && resolve(nuxt.options.buildDir, pattern) === appEntry ? "./" + relative(nuxt.options.buildDir, nodeAppEntry) : pattern);
            nodeTsConfig.include = [...new Set([...(nodeTsConfig.include ?? []), ...appDeclarations])];
            const ownReference = nodeReferences.findIndex(isOwnTypes);
            nodeReferences.splice(ownReference === -1 ? nodeReferences.length : ownReference, ownReference === -1 ? 0 : 1, { path: join(sourceTypesDir, "types.d.mts") });
            const { jsx, jsxImportSource } = tsConfig.compilerOptions ?? {};
            nodeTsConfig.compilerOptions = { ...(rootReferences && { erasableSyntaxOnly: true }), jsx, jsxImportSource, ...nodeTsConfig.compilerOptions };
            nodeTsConfig.compilerOptions.paths = { ...tsConfig.compilerOptions?.paths, ...nodeTsConfig.compilerOptions.paths };
            const appReference = references.findIndex(isOwnTypes);
            if (appReference !== -1) references.splice(appReference, 1);
            if (name) tsConfig.include = [...(tsConfig.include ?? []), ownTypes];
            for (const context of [tsConfig, serverTsConfig, sharedTsConfig].filter((context) => context !== undefined)) {
              context.compilerOptions = { ...context.compilerOptions, paths: { ...context.compilerOptions?.paths, ...ownPaths } };
            }
          });
        });
      },
    ],
  },
});
await writeFile(o.result, JSON.stringify({ perContext }));
process.exit(0);
`;
