import { describe, expect, it } from '@jest/globals';

import { TypeCheckReport } from '../../src/declarations/type-check-report.js';

describe('TypeCheckReport.report', () => {
  it('fails with the errors when strict', () => {
    expect(() => {
      new TypeCheckReport('strict', () => {}).report(
        'declarations: 1 type error(s)',
      );
    }).toThrow('declarations: 1 type error(s)');
  });

  it('reports the errors as a warning when relaxed, saying so', () => {
    const warned: string[] = [];
    new TypeCheckReport('warn', (message) => {
      warned.push(message);
    }).report('declarations: 1 type error(s)');
    expect(warned).toEqual([
      'declarations: 1 type error(s)\n(reported only: typeCheck is "warn")',
    ]);
  });
});
