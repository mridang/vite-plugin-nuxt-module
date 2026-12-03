import path from 'node:path';
import { searchForWorkspaceRoot } from 'vite';

import { NUXT_TYPE_CHECK, UNRESOLVED_MODULE_CODES } from './defaults.js';
import { DeclarationEmit } from './declaration-emit.js';
import { GlobalAliases } from './declarations/global-aliases.js';
import { TypeCheckReport } from './declarations/type-check-report.js';
import { AppTypes } from './declarations/app-types.js';
import { EntryReexports } from './declarations/entry-reexports.js';
import { VueTools } from './declarations/vue.js';
import { BuildPathGuard } from './no-build-paths.js';
import { TsconfigChain } from './nuxt-tsconfig.js';
import { posixPath } from './posix-path.js';
import { PackageResolver } from './resolve.js';
import { RuntimeDeclarationFiles } from './runtime-declaration-files.js';
import { Tsconfig } from './tsconfig.js';
import type { TypeCheck } from './defaults.js';
import type { OutsideSources } from './outside-sources.js';
import type { TypeCheckWarn } from './declarations/type-check-report.js';
import type { WrittenFile } from './no-build-paths.js';
import type { SpecifierScope } from './specifier-rewriter.js';
import type TS from 'typescript';

const DECLARATION_FILE_PATTERN = /\.d\.[cm]?ts$/u;

/** What the runtime declaration step needs. */
export interface RuntimeDeclarationsOptions {
  readonly root: string;
  readonly runtimeDir: string;
  readonly outDir: string;
  readonly tsconfig?: string;
  readonly scope: SpecifierScope;
  /** The bundled entries, by name, as absolute sources: their declarations inline what they re-export. */
  readonly entry?: Readonly<Record<string, string>>;
  /** The bundled entries' extension (`.mjs`). */
  readonly extension?: string;
  /** Finds the sources only the declarations reach, which then ship their declarations alone. */
  readonly outside?: OutsideSources;
  /** How an import TypeScript cannot resolve is reported (default `strict`: it fails the build). */
  readonly typeCheck?: TypeCheck;
  /** Where `typeCheck: "warn"` reports it (default the console). */
  readonly warn?: TypeCheckWarn;
}

/**
 * The runtime's `.d.ts`, emitted in process like `mkdist` does: a program over the runtime's
 * scripts (`.js` included) and `.vue` files, read through `vue-tsc`, per project that types them
 * (see {@link Tsconfig.projects}), with the ambient declarations that project compiles with. A declaration the compiler cannot emit fails the build, and so does an
 * import it cannot resolve (`#imports` before `prepare`), unless `typeCheck` relaxes that. Relative
 * specifiers then get explicit extensions and `#app` imports become `nuxt/app`. A source outside
 * the runtime that only a declaration imports ships its declaration too, unless a bundled entry
 * re-exports all of it (the import then points at the entry) or the types entry takes its place,
 * so no shipped declaration imports one that is not. A declaration that names the build machine's paths fails the build too.
 */
export class RuntimeDeclarations {
  /**
   * @param options - What the step needs.
   */
  public constructor(private readonly options: RuntimeDeclarationsOptions) {}

  /**
   * Emits and writes the declarations of `scripts` and `vues`.
   *
   * @param scripts - The absolute scripts, the outside sources among them.
   * @param vues - The absolute `.vue` files.
   * @returns Nothing once every declaration is written.
   * @throws {Error} When a declaration cannot be emitted, an import does not resolve under `strict`, or one names a build path.
   */
  public async emit(
    scripts: readonly string[],
    vues: readonly string[],
  ): Promise<void> {
    const o = this.options;
    const tsconfig = await new TsconfigChain(o.root, o.tsconfig).effective();
    const vue =
      vues.length > 0
        ? await VueTools.required(
            o.root,
            `nuxtModule: the runtime has .vue files (${vues.map((file) => path.relative(o.runtimeDir, file)).join(', ')}) to type`,
          )
        : undefined;
    const inputs = [...scripts, ...vues].map((file) => path.resolve(file));
    if (inputs.length === 0) {
      return;
    }
    const ts = vue?.ts ?? (await new PackageResolver(o.root).typescript());
    const shipped = await [
      ...new Tsconfig(tsconfig).projects(ts, inputs),
    ].reduce<Promise<readonly WrittenFile[]>>(
      async (previous, [project, files]) => [
        ...(await previous),
        ...(await this.emitProject(ts, vue, project, files)),
      ],
      Promise.resolve([]),
    );
    new BuildPathGuard(posixPath(searchForWorkspaceRoot(o.root))).assert(
      shipped,
    );
  }

  /**
   * Emits and writes the declarations of the files one project types.
   *
   * @param ts - The compiler.
   * @param vue - Vue's language tools, when the runtime has `.vue` files.
   * @param tsconfig - The project's tsconfig.
   * @param inputs - The absolute files it types.
   * @returns The files written.
   * @throws {Error} When a declaration cannot be emitted, or an import does not resolve under `strict`.
   */
  private async emitProject(
    ts: typeof TS,
    vue: VueTools | undefined,
    tsconfig: string,
    inputs: readonly string[],
  ): Promise<readonly WrittenFile[]> {
    const o = this.options;
    const project = new Tsconfig(tsconfig).parse(ts);
    const options = DeclarationEmit.compilerOptions(project.options);
    const written = new Map<string, string>();
    const host: TS.CompilerHost = {
      ...ts.createCompilerHost(options),
      writeFile: (name, text) => {
        // eslint-disable-next-line functional/immutable-data -- collects what the compiler emits into its in-memory host
        written.set(path.resolve(name), text);
      },
    };
    const createProgram = vue ? vue.createProgram(tsconfig) : ts.createProgram;
    const entries = Object.fromEntries(
      Object.entries(o.entry ?? {}).map(([name, file]) => [
        path.resolve(file),
        `${name}${o.extension ?? ''}`,
      ]),
    );
    const program = createProgram({
      rootNames: [
        ...inputs,
        ...Object.keys(entries),
        ...project.fileNames.filter((file) =>
          DECLARATION_FILE_PATTERN.test(file),
        ),
      ],
      options,
      host,
    });
    this.reportUnresolved(ts, program, inputs, host);
    const own = new Set(inputs);
    const failures = program
      .emit()
      .diagnostics.filter(
        (diagnostic) =>
          diagnostic.file && own.has(path.resolve(diagnostic.file.fileName)),
      );
    if (failures.length > 0) {
      throw new Error(
        `nuxtModule: cannot emit declarations for the runtime:\n${ts.formatDiagnostics(failures, host)}`,
      );
    }
    const reexports = EntryReexports.read(ts, program, entries);
    const { declared, shippedElsewhere } = o.outside
      ? await o.outside.declared(inputs, written, (source) =>
          reexports.entryOf(source),
        )
      : { declared: {}, shippedElsewhere: {} };
    const files = new RuntimeDeclarationFiles(
      {
        ...o,
        scope: {
          ...o.scope,
          entries: { ...shippedElsewhere, ...declared, ...o.scope.entries },
        },
      },
      new GlobalAliases(ts, program),
    );
    return [...inputs, ...Object.keys(declared)].reduce<
      Promise<readonly WrittenFile[]>
    >(
      async (previous, input) => [
        ...(await previous),
        ...(await files.write(input, written)),
      ],
      Promise.resolve([]),
    );
  }

  /**
   * Reports the imports TypeScript cannot resolve, as `typeCheck` asks.
   *
   * @param ts - The compiler.
   * @param program - The declaration program.
   * @param inputs - The files declared.
   * @param host - Formats the diagnostics.
   * @returns Nothing.
   * @throws {Error} Under `strict`, when an import does not resolve.
   */
  private reportUnresolved(
    ts: typeof TS,
    program: TS.Program,
    inputs: readonly string[],
    host: TS.FormatDiagnosticsHost,
  ): void {
    const mode = this.options.typeCheck ?? NUXT_TYPE_CHECK;
    const unresolved = (mode === 'off' ? [] : inputs).flatMap((input) => {
      const file = program.getSourceFile(input);
      return file
        ? program
            .getSemanticDiagnostics(file)
            .filter(
              (diagnostic) =>
                UNRESOLVED_MODULE_CODES.has(diagnostic.code) &&
                !AppTypes.isTemplateImport(ts, diagnostic),
            )
        : [];
    });
    if (unresolved.length > 0) {
      new TypeCheckReport(mode, this.options.warn).report(
        `nuxtModule: the runtime imports modules TypeScript cannot resolve, whose types its declarations would lose:\n${ts.formatDiagnostics(unresolved, host)}Run \`nuxi prepare\` (or set \`prepare: true\`) with a tsconfig that extends .nuxt/tsconfig.json, or declare them in the tsconfig's files.`,
      );
    }
  }
}
