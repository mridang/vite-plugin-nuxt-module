import { describe, expect, it } from '@jest/globals';

import { RestoredImports } from '../src/restored-imports.js';

describe('RestoredImports.restore', () => {
  it('puts back, in source order, the type imports a declaration refers to but lost', () => {
    const source =
      'import type { RouteLocation as Location, Other } from "#build/router";\nimport def from "#build/def";\nimport * as ns from "#build/ns";\nexport const a = (l: Location, d: def, n: ns.T) => l;\n';
    const declaration =
      'export declare const a: (l: Location, d: def, n: ns.T) => Location;\n';
    expect(RestoredImports.restore(declaration, 'a.ts', source)).toBe(
      [
        "import type { RouteLocation as Location } from '#build/router';",
        "import type def from '#build/def';",
        "import type * as ns from '#build/ns';",
        declaration,
      ].join('\n'),
    );
  });

  it('leaves a declaration whose names are all bound as it is', () => {
    const declaration =
      'import type { A } from "./a";\ninterface B<T> { a: A; t: T }\nexport type C = { [K in keyof B<A>]: B<A>[K] };\nexport type { B };\n';
    expect(RestoredImports.restore(declaration, 'a.ts', '')).toBe(declaration);
  });

  it('reads the imports of the scripts of a single-file component', () => {
    const source =
      '<script setup lang="ts">\nimport type { Props } from "#build/props";\n</script>\n';
    expect(
      RestoredImports.restore(
        'export declare const p: Props;\n',
        'C.vue',
        source,
      ),
    ).toBe(
      "import type { Props } from '#build/props';\nexport declare const p: Props;\n",
    );
  });
});
