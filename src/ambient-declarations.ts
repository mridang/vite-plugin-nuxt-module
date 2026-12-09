import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { matchesAnyGlob } from './glob.js';
import { ModuleCode } from './module-code.js';
import { ModuleSpecifiers } from './module-specifiers.js';
import { walk } from './walk.js';
import type { ESTree } from 'rolldown/utils';

/** The statements that make TypeScript read a file as a module rather than as a script. */
const MODULE_STATEMENTS: ReadonlySet<string> = new Set([
  'ImportDeclaration',
  'ExportNamedDeclaration',
  'ExportDefaultDeclaration',
  'ExportAllDeclaration',
  'TSExportAssignment',
]);

/**
 * The module's own `.d.ts` files outside its runtime directories and the tsconfig's `exclude`,
 * split into those that only declare globals and ambient modules (`globals`) and module
 * augmentations (`augmentations`), as `nuxt-module-build prepare` (`@nuxt/module-builder` 2) adds
 * them to the parts it generates. Other declaration files, which type only the files that import
 * them, are left out.
 */
export class AmbientDeclarations {
  /**
   * @param globals - Declaration files read as scripts.
   * @param augmentations - Declaration files that augment a module.
   */
  public constructor(
    public readonly globals: readonly string[],
    public readonly augmentations: readonly string[],
  ) {}

  /**
   * Finds the module's ambient declaration files.
   *
   * @param root - The module root.
   * @param ignored - The runtime directories and excluded paths, absolute.
   * @returns The declaration files, each list sorted.
   */
  public static async scan(
    root: string,
    ignored: readonly string[],
  ): Promise<AmbientDeclarations> {
    const ignore = ignored.flatMap((pattern) => {
      const relative = path.relative(root, pattern).split(path.sep).join('/');
      return [relative, `${relative}/**`];
    });
    const found = await walk(root);
    const files = found
      .filter(
        (file) =>
          file.endsWith('.d.ts') &&
          !file.split('/').some((segment) => segment.startsWith('.')) &&
          !matchesAnyGlob(file, ignore),
      )
      .map((file) => path.join(root, file))
      .filter((file) => ModuleCode.isModuleFile(file, root));
    const kinds = await Promise.all(
      files.map(async (file) =>
        AmbientDeclarations.kind(
          ModuleSpecifiers.parse(await readFile(file, 'utf8'), file),
        ),
      ),
    );
    const globals = files.filter((_, index) => kinds[index] === 'global');
    const augmentations = files.filter(
      (_, index) => kinds[index] === 'augmentation',
    );
    return new AmbientDeclarations(globals, augmentations);
  }

  /**
   * Whether a declaration file only declares globals and ambient modules, augments a module, or
   * neither (it types only the files that import it).
   *
   * @param program - The parsed file.
   * @returns Its kind.
   */
  private static kind(
    program: ESTree.Program,
  ): 'global' | 'augmentation' | undefined {
    if (!AmbientDeclarations.isExternalModule(program)) {
      return 'global';
    }
    return program.body.some(
      (statement) =>
        (statement.type === 'ExportNamedDeclaration'
          ? statement.declaration
          : statement
        )?.type === 'TSModuleDeclaration',
    )
      ? 'augmentation'
      : undefined;
  }

  /**
   * Whether TypeScript reads `program` as a module, rather than as a script that declares globals.
   *
   * @param program - The parsed file.
   * @returns Whether it is a module.
   */
  private static isExternalModule(program: ESTree.Program): boolean {
    return (
      ModuleSpecifiers.contains(
        program,
        (node) => node.type === 'MetaProperty' && node.meta.name === 'import',
      ) ||
      program.body.some(
        (statement) =>
          MODULE_STATEMENTS.has(statement.type) ||
          (statement.type === 'TSImportEqualsDeclaration' &&
            statement.moduleReference.type === 'TSExternalModuleReference'),
      )
    );
  }
}
