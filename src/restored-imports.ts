import { ModuleSpecifiers } from './module-specifiers.js';
import { isRecord } from './is-record.js';
import type { LocatedNode } from './module-specifiers.js';
import type { ESTree } from 'rolldown/utils';

/** A `<script>` block of a single-file component, its opening tag and its content. */
const SFC_SCRIPT_PATTERN =
  /(<script\b(?:[^>"']|"[^"]*"|'[^']*')*>)([\s\S]*?)<\/script\b[^>]*>/giu;
/** The `lang` attribute of a `<script>` tag. */
const SFC_LANG_PATTERN = /\blang\s*=\s*["']?(\w+)/u;
/** The nodes that declare the name of their `id` in the block they are in. */
const DECLARED_TYPES: ReadonlySet<string> = new Set([
  'TSInterfaceDeclaration',
  'TSTypeAliasDeclaration',
  'ClassDeclaration',
  'TSEnumDeclaration',
  'FunctionDeclaration',
  'TSDeclareFunction',
  'VariableDeclarator',
]);

/** The names a node refers to and the names it declares, each with where. */
interface Bindings {
  readonly referenced: readonly (readonly [string, ESTree.Node])[];
  readonly declared: readonly (readonly [string, ESTree.Node | undefined])[];
}

/** What one node refers to, maybe no name, and what it declares. */
interface NodeBindings {
  readonly referenced: readonly (readonly [string | undefined, ESTree.Node])[];
  readonly declared: Bindings['declared'];
}

/**
 * Puts back the imports of a source that its emitted declaration refers to by name but no longer
 * imports, as `@nuxt/module-builder` 2 does. TypeScript leaves out a named type import from a
 * module declared as `declare module '#build/*'` while keeping the references to it, and the app
 * that installs the module resolves the alias.
 */
export class RestoredImports {
  /**
   * `declaration` with the imports of `source` (whose contents are `code`) it refers to by name
   * but no longer imports.
   *
   * @param declaration - The emitted declaration.
   * @param source - The source file.
   * @param code - Its contents.
   * @returns The declaration.
   */
  public static restore(
    declaration: string,
    source: string,
    code: string,
  ): string {
    const missing = RestoredImports.unboundNames(declaration);
    if (missing.length === 0) {
      return declaration;
    }
    const { imports } = RestoredImports.importDeclarations(
      source,
      code,
    ).reduce<{
      readonly pending: ReadonlySet<string>;
      readonly imports: readonly string[];
    }>(
      (state, statement) => {
        const escaped = statement.source.value.replaceAll("'", String.raw`\'`);
        const specifier = `'${escaped}'`;
        const bound = statement.specifiers.filter((element) =>
          state.pending.has(element.local.name),
        );
        const defaults = bound.flatMap((element) =>
          element.type === 'ImportDefaultSpecifier'
            ? [`import type ${element.local.name} from ${specifier};`]
            : [],
        );
        const namespaces = bound.flatMap((element) =>
          element.type === 'ImportNamespaceSpecifier'
            ? [`import type * as ${element.local.name} from ${specifier};`]
            : [],
        );
        const names = bound.flatMap((element) => {
          if (element.type !== 'ImportSpecifier') {
            return [];
          }
          if (element.imported.start === element.local.start) {
            return [element.local.name];
          }
          const imported =
            element.imported.type === 'Literal'
              ? JSON.stringify(element.imported.value)
              : element.imported.name;
          return [`${imported} as ${element.local.name}`];
        });
        const boundNames = new Set(bound.map((element) => element.local.name));
        return {
          pending: new Set(
            [...state.pending].filter((name) => !boundNames.has(name)),
          ),
          imports: [
            ...state.imports,
            ...defaults,
            ...namespaces,
            ...(names.length > 0
              ? [`import type { ${names.join(', ')} } from ${specifier};`]
              : []),
          ],
        };
      },
      { pending: new Set(missing), imports: [] },
    );
    return imports.length > 0
      ? `${imports.join('\n')}\n${declaration}`
      : declaration;
  }

  /**
   * The names that `declaration` refers to without declaring or importing them where it refers to
   * them.
   *
   * @param declaration - A declaration file's text.
   * @returns The names, each once.
   */
  private static unboundNames(declaration: string): string[] {
    const located = ModuleSpecifiers.located(
      ModuleSpecifiers.parse(declaration, 'declaration.d.ts'),
    );
    const ancestorsOf = new Map(
      located.map(({ node, ancestors }) => [node, ancestors] as const),
    );
    const bindings = located.map((entry) => RestoredImports.bindings(entry));
    const referenced = bindings.flatMap((binding) => binding.referenced);
    const declared = bindings.flatMap((binding) => binding.declared);
    const within = (
      node: ESTree.Node,
      scope: ESTree.Node | undefined,
    ): boolean =>
      scope !== undefined &&
      (node === scope || (ancestorsOf.get(node) ?? []).includes(scope));
    return [
      ...new Set(
        referenced.flatMap(([name, node]) =>
          declared.some(
            ([local, scope]) => local === name && within(node, scope),
          )
            ? []
            : [name],
        ),
      ),
    ];
  }

  /**
   * The names one node refers to, each with the node that refers to it, and the names it
   * declares, each with the node it is in scope in.
   *
   * @param located - The node, with its ancestors.
   * @returns What it refers to and what it declares.
   */
  private static bindings({ node, ancestors }: LocatedNode): Bindings {
    const block = ancestors.find(
      ({ type }) => type === 'TSModuleBlock' || type === 'Program',
    );
    const id: unknown =
      DECLARED_TYPES.has(node.type) && 'id' in node ? node.id : undefined;
    const own =
      isRecord(id) && id.type === 'Identifier' && typeof id.name === 'string'
        ? [[id.name, block] as const]
        : [];
    const { referenced, declared } = RestoredImports.nodeBindings(
      node,
      ancestors,
      block,
    );
    return {
      referenced: referenced.flatMap(([name, at]) =>
        name === undefined ? [] : [[name, at] as const],
      ),
      declared: [...declared, ...own],
    };
  }

  /**
   * What {@link bindings} reads from the type of one node.
   *
   * @param node - The node.
   * @param ancestors - Its ancestors, the nearest first.
   * @param block - The block it is in.
   * @returns The names it refers to, maybe none, and the names it declares.
   */
  private static nodeBindings(
    node: ESTree.Node,
    ancestors: readonly ESTree.Node[],
    block: ESTree.Node | undefined,
  ): NodeBindings {
    const none: NodeBindings = { referenced: [], declared: [] };
    const [parent, grandparent] = ancestors;
    switch (node.type) {
      case 'TSTypeReference': {
        return {
          referenced: [[RestoredImports.leftmost(node.typeName), node]],
          declared: [],
        };
      }
      case 'TSTypeQuery': {
        return {
          referenced: [[RestoredImports.leftmost(node.exprName), node]],
          declared: [],
        };
      }
      case 'TSClassImplements':
      case 'TSInterfaceHeritage':
      case 'TSInstantiationExpression': {
        return {
          referenced: [[RestoredImports.leftmost(node.expression), node]],
          declared: [],
        };
      }
      case 'ClassDeclaration':
      case 'ClassExpression': {
        return node.superClass
          ? {
              referenced: [
                [RestoredImports.leftmost(node.superClass), node.superClass],
              ],
              declared: [],
            }
          : none;
      }
      case 'ExportNamedDeclaration': {
        return node.source
          ? none
          : {
              referenced: node.specifiers.map(
                (specifier) =>
                  [
                    specifier.local.type === 'Literal'
                      ? specifier.local.value
                      : specifier.local.name,
                    specifier,
                  ] as const,
              ),
              declared: [],
            };
      }
      case 'ExportDefaultDeclaration': {
        return node.declaration.type === 'Identifier'
          ? { referenced: [[node.declaration.name, node]], declared: [] }
          : none;
      }
      case 'TSExportAssignment': {
        return node.expression.type === 'Identifier'
          ? { referenced: [[node.expression.name, node]], declared: [] }
          : none;
      }
      case 'TSTypeParameter': {
        if (parent.type !== 'TSInferType') {
          return {
            referenced: [],
            declared: [[node.name.name, grandparent]],
          };
        }
        const conditional = ancestors
          .slice(1)
          .find(({ type }) => type === 'TSConditionalType');
        const scopes =
          conditional?.type === 'TSConditionalType'
            ? [conditional.extendsType, conditional.trueType]
            : [parent];
        return {
          referenced: [],
          declared: scopes.map((scope) => [node.name.name, scope] as const),
        };
      }
      case 'TSMappedType': {
        return {
          referenced: [],
          declared: [[RestoredImports.mappedKey(node), node]],
        };
      }
      case 'ImportSpecifier':
      case 'ImportDefaultSpecifier':
      case 'ImportNamespaceSpecifier': {
        return { referenced: [], declared: [[node.local.name, block]] };
      }
      case 'TSModuleDeclaration': {
        return {
          referenced: [],
          declared: RestoredImports.moduleNames(node.id).map(
            (name) => [name, block] as const,
          ),
        };
      }
      default: {
        return none;
      }
    }
  }

  /**
   * The key of a mapped type.
   *
   * @param node - The mapped type.
   * @returns Its key's name.
   */
  private static mappedKey(node: ESTree.TSMappedType): string {
    // oxc names the key `key` in recent versions and `typeParameter.name` in older ones.
    const key: unknown = node.key;
    if (isRecord(key) && 'name' in key) {
      return String(key.name);
    }
    const parameter: unknown =
      'typeParameter' in node ? node.typeParameter : undefined;
    const parameterName: unknown = isRecord(parameter)
      ? parameter.name
      : undefined;
    return isRecord(parameterName) && 'name' in parameterName
      ? String(parameterName.name)
      : '';
  }

  /**
   * The names a `declare module` / `namespace` declaration binds.
   *
   * @param id - Its name.
   * @returns The names.
   */
  private static moduleNames(
    id: ESTree.TSModuleDeclaration['id'] | ESTree.TSTypeName,
  ): string[] {
    const name = id.type === 'TSQualifiedName' ? id.right : id;
    return [
      ...(name.type === 'Identifier' ? [name.name] : []),
      ...(id.type === 'TSQualifiedName'
        ? RestoredImports.moduleNames(id.left)
        : []),
    ];
  }

  /**
   * The leftmost identifier of a qualified name or a property access, if it starts with one.
   *
   * @param start - The node.
   * @returns The identifier's name.
   */
  private static leftmost(start: ESTree.Node | null): string | undefined {
    if (start?.type === 'TSQualifiedName') {
      return RestoredImports.leftmost(start.left);
    }
    if (start?.type === 'MemberExpression' && !start.computed) {
      return RestoredImports.leftmost(start.object);
    }
    return start?.type === 'Identifier' ? start.name : undefined;
  }

  /**
   * The import declarations of a source, or of the scripts of a single-file component.
   *
   * @param source - The source file.
   * @param code - Its contents.
   * @returns The import declarations.
   */
  private static importDeclarations(
    source: string,
    code: string,
  ): ESTree.ImportDeclaration[] {
    const scripts = source.endsWith('.vue')
      ? Array.from(code.matchAll(SFC_SCRIPT_PATTERN), ([, tag, content]) => ({
          filename: `${source}.${SFC_LANG_PATTERN.exec(tag)?.[1] ?? 'ts'}`,
          content,
        }))
      : [{ filename: source, content: code }];
    return scripts.flatMap(({ filename, content }) =>
      ModuleSpecifiers.parse(content, filename).body.filter(
        (statement): statement is ESTree.ImportDeclaration =>
          statement.type === 'ImportDeclaration',
      ),
    );
  }
}
