/** A Nuxt app that installs a built module, and the HTTP status each of its routes must answer with. */
export interface SmokeApp {
  /** Packages the app needs next to `nuxt` and the module (`name@range`). */
  readonly dependencies: readonly string[];
  /** Each route requested from the running app, mapped to the status `@nuxt/module-builder`'s build answers with. */
  readonly routes: Readonly<Record<string, number>>;
}

/** A published Nuxt module, built once with its own `@nuxt/module-builder` and once with this plugin. */
export interface ConformanceModule {
  /** Short name: the directory of its app fixture under `apps/` and its key in `expectations.json`. */
  readonly name: string;
  /** The GitHub repository, `owner/name`. */
  readonly repository: string;
  /** The release tag the repository is cloned at. */
  readonly tag: string;
  /** Shell commands that build `dist/` with the module's own `@nuxt/module-builder`. */
  readonly baseline: readonly string[];
  /** The `nuxtModule()` options, as the object literal written into `vite.config.ts`. */
  readonly options: string;
  /** Development dependencies installed next to `vite` and this plugin (`name@range`). */
  readonly devDependencies: readonly string[];
  /** Shell commands run before `vite build`. */
  readonly before: readonly string[];
  /** Shell commands run after a successful `vite build`. */
  readonly after: readonly string[];
  /** More of the module's Vite config: imports, and plugins listed after `nuxtModule()`. */
  readonly vite?: {
    readonly imports: readonly string[];
    readonly plugins: readonly string[];
  };
  /** The app the plugin's build is installed into. */
  readonly app: SmokeApp;
}

/** The modules of the trial that compared this plugin with `@nuxt/module-builder`, at the tags it used. */
export const CONFORMANCE_MODULES: readonly ConformanceModule[] = [
  {
    name: 'color-mode',
    repository: 'nuxt-modules/color-mode',
    tag: 'v4.1.0',
    baseline: ['pnpm run prepack'],
    options: '{ prepare: true }',
    devDependencies: [],
    before: [],
    after: [],
    vite: {
      imports: [
        "import { readFile, writeFile } from 'node:fs/promises';",
        "import { minifySync } from 'vite';",
      ],
      plugins: [
        "{ name: 'minified-script', apply: 'build', async closeBundle() { const code = await readFile('src/script.js', 'utf8'); await writeFile('dist/script.min.js', minifySync('script.js', code, { compress: false }).code); } }",
      ],
    },
    app: { dependencies: [], routes: { '/': 200, '/feature': 200 } },
  },
  {
    name: 'i18n',
    repository: 'nuxt-modules/i18n',
    tag: 'v10.7.0',
    baseline: ['pnpm run build'],
    options: '{ prepare: true }',
    devDependencies: [],
    before: [],
    after: [],
    app: { dependencies: [], routes: { '/': 200, '/fr': 200, '/en-US': 404 } },
  },
  {
    name: 'image',
    repository: 'nuxt/image',
    tag: 'v2.2.1',
    baseline: ['pnpm run prepack'],
    options: "{ prepare: true, extension: '.js' }",
    devDependencies: ['vue-sfc-transformer@^0.3.6'],
    before: [],
    after: [],
    app: {
      dependencies: ['ipx@^4.1.0'],
      routes: { '/': 200, '/picture': 200, '/_ipx/w_64/logo.png': 200 },
    },
  },
  {
    name: 'icon',
    repository: 'nuxt/icon',
    tag: 'v2.6.4',
    baseline: ['pnpm run build'],
    options:
      "{ prepare: true, entry: { vite: 'src/vite.ts', utils: 'src/utils.ts' }, external: ['vite'] }",
    devDependencies: [],
    before: [],
    after: [],
    app: {
      dependencies: ['@iconify-json/lucide@^1'],
      routes: {
        '/': 200,
        '/svg': 200,
        '/api/_nuxt_icon/lucide.json?icons=home': 200,
      },
    },
  },
  {
    name: 'supabase',
    repository: 'nuxt-modules/supabase',
    tag: 'v2.1.0',
    baseline: [
      './node_modules/.bin/nuxt-module-build prepare',
      'pnpm run build',
    ],
    options: '{ prepare: true }',
    devDependencies: [],
    before: [],
    after: [],
    app: { dependencies: [], routes: { '/': 200, '/api/sb': 200 } },
  },
  {
    name: 'fonts',
    repository: 'nuxt/fonts',
    tag: 'v1.2.2',
    baseline: ['pnpm run build'],
    options: "{ prepare: true, entry: { utils: 'src/utils.ts' } }",
    devDependencies: [],
    before: [],
    after: [],
    app: { dependencies: [], routes: { '/': 200 } },
  },
  {
    name: 'mdc',
    repository: 'nuxt-content/mdc',
    tag: 'v0.23.4',
    baseline: ['pnpm run build'],
    options:
      "{ prepare: true, entry: { config: 'src/config.ts' }, external: ['hast'] }",
    devDependencies: ['vue-sfc-transformer@^0.3.6'],
    before: [],
    after: [],
    app: {
      dependencies: [],
      routes: {
        '/': 200,
        '/code': 200,
        '/api/_mdc/highlight?code=const%20a%3D1&lang=ts&theme=%22github-light%22': 200,
      },
    },
  },
  {
    name: 'content',
    repository: 'nuxt/content',
    tag: 'v3.17.0',
    baseline: [
      './node_modules/.bin/nuxt-module-build prepare',
      'pnpm run prepack',
    ],
    options:
      "{ prepare: true, entry: { preview: 'src/preview.ts' }, transpileDirs: ['src/features'], external: ['untyped', 'bun:sqlite', 'bun:test'], allowWarnings: ['INEFFECTIVE_DYNAMIC_IMPORT'], commonjs: true }",
    devDependencies: ['vue-sfc-transformer@^0.3.6'],
    before: [],
    after: [],
    app: {
      dependencies: ['nuxt-llms@^0.3.2'],
      routes: {
        '/': 200,
        '/hello': 200,
        '/llms.txt': 200,
        '/raw/hello.md': 200,
      },
    },
  },
  {
    name: 'nuxt-security',
    repository: 'Baroshem/nuxt-security',
    tag: 'v2.7.0',
    baseline: ['./node_modules/.bin/nuxt-module-build prepare', 'yarn prepack'],
    options: '{ prepare: true }',
    devDependencies: [],
    before: [],
    after: [],
    app: { dependencies: [], routes: { '/': 200, '/api/hello': 200 } },
  },
  {
    name: 'element-plus',
    repository: 'element-plus/element-plus-nuxt',
    tag: 'v1.2.1',
    baseline: ['pnpm run build'],
    options:
      "{ prepare: true, runtimeDir: false, external: ['element-plus', 'element-plus/es/component'], dts: { compatible: true } }",
    devDependencies: [],
    before: ['pnpm run dev:prepare'],
    after: [],
    app: {
      dependencies: ['element-plus@^2', '@element-plus/icons-vue@^2'],
      routes: { '/': 200 },
    },
  },
  {
    name: 'turnstile',
    repository: 'nuxt-modules/turnstile',
    tag: 'v1.1.3',
    baseline: ['pnpm run build'],
    options: "{ prepare: true, external: ['node:url'], commonjs: true }",
    devDependencies: ['vue-sfc-transformer@^0.3.6'],
    before: [],
    after: [],
    app: {
      dependencies: [],
      routes: { '/': 200, '/api/verify': 200, '/_turnstile/validate': 404 },
    },
  },
  {
    name: 'html-validator',
    repository: 'nuxt-modules/html-validator',
    tag: 'v2.1.0',
    baseline: [
      './node_modules/.bin/nuxt-module-build prepare',
      'pnpm run prepack',
    ],
    options: '{ prepare: true }',
    devDependencies: [],
    before: [],
    after: [],
    app: { dependencies: [], routes: { '/': 200 } },
  },
  {
    name: 'ionic',
    repository: 'nuxt-modules/ionic',
    tag: 'v1.0.1',
    baseline: ['pnpm run build'],
    options: '{ prepare: true }',
    devDependencies: ['vue-sfc-transformer@^0.3.6'],
    before: [],
    after: [],
    app: { dependencies: [], routes: { '/': 200 } },
  },
];
