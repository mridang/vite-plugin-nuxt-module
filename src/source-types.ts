import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { exists, firstFound } from './exists.js';
import { ModuleCode } from './module-code.js';
import { ModuleSpecifiers } from './module-specifiers.js';
import type { ESTree } from 'rolldown/utils';

/** The module entry's interfaces that `types.d.mts` merges into Nuxt's, and the interface each extends. */
const AUGMENTED: readonly (readonly [string, string])[] = [
  ['ModuleHooks', 'NuxtHooks'],
  ['ModuleRuntimeHooks', 'RuntimeNuxtHooks'],
  ['ModuleRuntimeConfig', 'RuntimeConfig'],
  ['ModulePublicRuntimeConfig', 'PublicRuntimeConfig'],
];

/** The declaration files a re-exported path without a source may stand for, by its extension. */
const DECLARATION_SUFFIXES: ReadonlyMap<string, readonly string[]> = new Map([
  ['', ['.d.ts', '.d.mts', '.d.cts', '/index.d.ts', '/index.d.mts']],
  ['.js', ['.d.ts']],
  ['.mjs', ['.d.mts']],
  ['.cjs', ['.d.cts']],
]);
/** A TypeScript extension, with its format (`m`, `c` or none). */
const TS_EXTENSION_PATTERN = /\.([cm]?)tsx?$/u;
/** A JavaScript extension a declaration file may stand behind. */
const JS_EXTENSION_PATTERN = /\.[cm]?js$/u;
/** Three or more line breaks in a row. */
const BLANK_LINES_PATTERN = /[\n\r]{3,}/gu;

/** One export statement of a source: the names it exports, and where from. */
interface SourceExport {
  readonly specifier?: string;
  readonly star?: boolean;
  readonly names: readonly string[];
}

/**
 * The `module.d.mts` and `types.d.mts` that `nuxt-module-build prepare` (`@nuxt/module-builder` 2)
 * writes over a module's sources, so that types read the module's own package name from them
 * before it is built.
 */
export class SourceTypes {
  /**
   * Writes `module.d.mts`, which re-exports `entry` (or `reExported`, such as where the
   * declarations of `entry` are written), and the `types.d.mts` that adds its type augmentations,
   * into `dir`, which is emptied first.
   *
   * @param dir - The directory.
   * @param entry - The module's source entry.
   * @param reExported - The path `module.d.mts` re-exports, `entry` by default.
   * @returns Nothing once written.
   */
  public static async write(
    dir: string,
    entry: string,
    reExported = entry,
  ): Promise<void> {
    const hasDefaultExport = SourceTypes.parseExports(
      await readFile(entry, 'utf8'),
      entry,
    ).some((statement) => statement.names.includes('default'));
    const relative = path
      .relative(dir, reExported)
      .split(path.sep)
      .join('/')
      .replace(TS_EXTENSION_PATTERN, '.$1js');
    const specifier = relative.startsWith('.') ? relative : `./${relative}`;
    await rm(dir, { recursive: true, force: true });
    await mkdir(dir, { recursive: true });
    await writeFile(
      path.join(dir, 'module.d.mts'),
      `${[
        `export * from '${specifier}'`,
        ...(hasDefaultExport ? [`export { default } from '${specifier}'`] : []),
      ].join('\n')}\n`,
      'utf8',
    );
    await writeFile(
      path.join(dir, 'types.d.mts'),
      SourceTypes.types(await SourceTypes.exportedNames(entry)),
      'utf8',
    );
  }

  /**
   * Whether the `types.d.mts` of `entry` augments Nuxt's types with interfaces it may export.
   *
   * @param entry - The module's source entry.
   * @returns Whether it does.
   */
  public static async augmentsNuxtTypes(entry: string): Promise<boolean> {
    const names = await SourceTypes.exportedNames(entry);
    return !names || AUGMENTED.some(([name]) => names.has(name));
  }

  /**
   * The text of `types.d.mts` over a `module.d.mts` that re-exports the module's sources.
   *
   * @param exported - The names the sources export, `undefined` when any name may be exported.
   * @returns The text.
   */
  private static types(exported: ReadonlySet<string> | undefined): string {
    const hasTypeExport = (name: string): boolean =>
      !exported || exported.has(name);
    const declaresOptions = hasTypeExport('ModuleOptions');
    const augmented = AUGMENTED.filter(([name]) => hasTypeExport(name));
    const schemaImports = declaresOptions ? [] : ['NuxtModule'];
    const moduleImports = [
      ...(declaresOptions ? [] : ['default as Module']),
      ...augmented.map(([name]) => name),
    ];
    const shim = ([name, base]: readonly [string, string]): string =>
      `  interface ${base} extends ${name} {}`;
    const appShims = augmented.flatMap((augmentation) =>
      augmentation[1] === 'RuntimeNuxtHooks' ? [shim(augmentation)] : [],
    );
    const schemaShims = augmented.flatMap((augmentation) =>
      augmentation[1] === 'RuntimeNuxtHooks' ? [] : [shim(augmentation)],
    );
    const moduleExports = declaresOptions
      ? []
      : [
          'export type ModuleOptions = typeof Module extends NuxtModule<infer O> ? Partial<O> : Record<string, any>',
        ];
    const text = `
  ${schemaImports.length > 0 ? `import type { ${schemaImports.join(', ')} } from '@nuxt/schema'` : ''}

${moduleImports.length > 0 ? `import type { ${moduleImports.join(', ')} } from './module.mjs'` : ''}

${appShims.length > 0 ? `declare module '#app' {\n${appShims.join('\n')}\n}\n` : ''}
${schemaShims.length > 0 ? `declare module '@nuxt/schema' {\n${schemaShims.join('\n')}\n}\n` : ''}
${moduleExports.length > 0 ? `\n${moduleExports.join('\n')}` : ''}
export * from "./module.mjs"
export { default } from "./module.mjs"


`;
    return `${text.trim().replaceAll(BLANK_LINES_PATTERN, '\n\n')}\n`;
  }

  /**
   * The names a source file exports, following star re-exports of relative files.
   *
   * @param file - The source file.
   * @param seen - The files already read.
   * @returns The names, or `undefined` when a star re-export cannot be followed and may export any name.
   */
  private static async exportedNames(
    file: string,
    seen: ReadonlySet<string> = new Set(),
  ): Promise<Set<string> | undefined> {
    if (seen.has(file)) {
      return new Set();
    }
    const statements = SourceTypes.parseExports(
      await readFile(file, 'utf8'),
      file,
    );
    const following = new Set([...seen, file]);
    const exported = await Promise.all(
      statements.map(async (statement) => {
        if (!statement.star || statement.names.length > 0) {
          return statement.names;
        }
        const target = statement.specifier?.startsWith('.')
          ? await SourceTypes.probeWithDeclarations(
              path.resolve(path.dirname(file), statement.specifier),
            )
          : undefined;
        const reExported = target
          ? await SourceTypes.exportedNames(target, following)
          : undefined;
        return reExported
          ? [...reExported].filter((name) => name !== 'default')
          : undefined;
      }),
    );
    return exported.includes(undefined)
      ? undefined
      : new Set(exported.flatMap((names) => names ?? []));
  }

  /**
   * The source file `file` resolves to, or the declaration file when there is no source.
   *
   * @param file - The path a specifier names.
   * @returns The file, when there is one.
   */
  private static async probeWithDeclarations(
    file: string,
  ): Promise<string | undefined> {
    const extension = JS_EXTENSION_PATTERN.exec(file)?.[0] ?? '';
    const base = file.slice(0, file.length - extension.length);
    return (
      (await ModuleCode.probe(file)) ??
      firstFound(DECLARATION_SUFFIXES.get(extension) ?? [], async (suffix) =>
        (await exists(base + suffix)) ? base + suffix : undefined,
      )
    );
  }

  /**
   * The export statements of a source.
   *
   * @param code - The source.
   * @param filename - Its file name.
   * @returns Each export statement's names and specifier.
   */
  private static parseExports(
    code: string,
    filename: string,
  ): readonly SourceExport[] {
    return ModuleSpecifiers.parse(code, filename).body.flatMap(
      (statement): SourceExport[] => {
        if (
          statement.type === 'ExportNamedDeclaration' &&
          statement.declaration
        ) {
          return [{ names: SourceTypes.declaredNames(statement.declaration) }];
        }
        if (statement.type === 'ExportNamedDeclaration') {
          return [
            {
              specifier: statement.source?.value,
              names: statement.specifiers.map((element) =>
                SourceTypes.exportName(element.exported),
              ),
            },
          ];
        }
        if (statement.type === 'ExportAllDeclaration') {
          return [
            {
              specifier: statement.source.value,
              star: true,
              names: statement.exported
                ? [SourceTypes.exportName(statement.exported)]
                : [],
            },
          ];
        }
        return statement.type === 'ExportDefaultDeclaration'
          ? [{ names: ['default'] }]
          : [];
      },
    );
  }

  /**
   * The name of an export specifier's exported or local name.
   *
   * @param name - The name node.
   * @returns The name.
   */
  private static exportName(name: ESTree.ModuleExportName): string {
    return name.type === 'Literal' ? name.value : name.name;
  }

  /**
   * The names a declaration declares.
   *
   * @param declaration - The declaration.
   * @returns The names.
   */
  private static declaredNames(declaration: ESTree.Declaration): string[] {
    if (declaration.type === 'VariableDeclaration') {
      return declaration.declarations.flatMap((declarator) =>
        SourceTypes.bindingNames(declarator.id),
      );
    }
    if (!('id' in declaration) || !declaration.id) {
      return [];
    }
    const id =
      declaration.id.type === 'TSQualifiedName'
        ? SourceTypes.leftmost(declaration.id)
        : declaration.id;
    return id.type === 'Identifier' ? [id.name] : [];
  }

  /**
   * The leftmost name of a qualified name.
   *
   * @param name - The name.
   * @returns Its leftmost part.
   */
  private static leftmost(name: ESTree.TSTypeName): ESTree.Node {
    return name.type === 'TSQualifiedName'
      ? SourceTypes.leftmost(name.left)
      : name;
  }

  /**
   * The names a binding pattern binds.
   *
   * @param pattern - The pattern.
   * @returns The names.
   */
  private static bindingNames(
    pattern: ESTree.BindingPattern | ESTree.BindingRestElement,
  ): string[] {
    switch (pattern.type) {
      case 'Identifier': {
        return [pattern.name];
      }
      case 'AssignmentPattern': {
        return SourceTypes.bindingNames(pattern.left);
      }
      case 'ObjectPattern': {
        return pattern.properties.flatMap((property) =>
          SourceTypes.bindingNames(
            property.type === 'RestElement'
              ? property.argument
              : property.value,
          ),
        );
      }
      case 'ArrayPattern': {
        return pattern.elements.flatMap((element) => {
          if (!element) {
            return [];
          }
          return SourceTypes.bindingNames(
            element.type === 'RestElement' ? element.argument : element,
          );
        });
      }
      default: {
        return [];
      }
    }
  }
}
