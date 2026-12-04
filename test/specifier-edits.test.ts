import { describe, expect, it } from '@jest/globals';

import { SpecifierEdits } from '../src/specifier-edits.js';

describe('SpecifierEdits.edits', () => {
  const to = (spec: string) => (spec.startsWith('./') ? `.${spec}` : undefined);

  it('finds the specifiers of imports, re-exports, dynamic imports and import types of a module', async () => {
    const code =
      'import a from "./a";\nexport * from "./b";\nexport { c } from "./c";\nconst d = () => import("./d");\nimport e from "pkg";\n';
    expect(
      SpecifierEdits.apply(
        code,
        await new SpecifierEdits(code, 'js').edits(to),
      ),
    ).toBe(
      'import a from "../a";\nexport * from "../b";\nexport { c } from "../c";\nconst d = () => import("../d");\nimport e from "pkg";\n',
    );
  });

  it('finds the specifiers of a declaration, import types included, and keeps their quotes', async () => {
    const code =
      'import type { A } from \'./a\';\nexport declare const b: import("./b").B;\n';
    expect(
      SpecifierEdits.apply(
        code,
        await new SpecifierEdits(code, 'dts').edits(to),
      ),
    ).toBe(
      'import type { A } from \'../a\';\nexport declare const b: import("../b").B;\n',
    );
  });

  it('finds the specifiers of the require calls of a CommonJS module', async () => {
    const code =
      'const a = require("./a");\nrequire(\'./b\');\nconst c = require("pkg");\n';
    expect(
      SpecifierEdits.apply(
        code,
        await new SpecifierEdits(code, 'js').edits(to),
      ),
    ).toBe(
      'const a = require("../a");\nrequire(\'../b\');\nconst c = require("pkg");\n',
    );
  });

  it('leaves calls of other functions and of a require member alone', async () => {
    const code =
      'load("./a");\nmodule.require("./b");\nrequire(name);\nrequire.resolve("./c");\n';
    expect(
      SpecifierEdits.apply(
        code,
        await new SpecifierEdits(code, 'js').edits(to),
      ),
    ).toBe(code);
  });

  it('leaves strings that merely look like imports alone', async () => {
    const code =
      'const text = \'from "./a"\';\n// import "./b"\nexport const c = import_("./c");\n';
    expect(
      SpecifierEdits.apply(
        code,
        await new SpecifierEdits(code, 'js').edits(to),
      ),
    ).toBe(code);
  });

  it('writes a specifier with a quote in it as a JSON string', async () => {
    const code = "import a from './a';\n";
    expect(
      SpecifierEdits.apply(
        code,
        await new SpecifierEdits(code, 'js').edits(() => "./it's"),
      ),
    ).toBe('import a from "./it\'s";\n');
  });
});
