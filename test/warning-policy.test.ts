import { describe, expect, it, jest } from '@jest/globals';

import { BuildOutcome } from '../src/build-outcome.js';
import { WarningPolicy } from '../src/warning-policy.js';

describe('WarningPolicy.isAllowed', () => {
  it.each([
    ['PLUGIN_TIMINGS', [], true],
    ['EVAL', ['EVAL'], true],
    ['EVAL', [], false],
    [undefined, [], false],
  ])('allows %s with %j: %s', (code, allow, expected) => {
    expect(WarningPolicy.isAllowed(code, allow)).toBe(expected);
  });
});

describe('WarningPolicy', () => {
  it('throws on a warning log, naming its code', () => {
    expect(() =>
      new WarningPolicy([]).onLog(
        'warn',
        { code: 'EVAL', message: 'm' },
        jest.fn(),
      ),
    ).toThrow('EVAL: m');
  });

  it('passes other levels to the handler', () => {
    const handler = jest.fn();
    new WarningPolicy([]).onLog('info', { message: 'm' }, handler);
    expect(handler).toHaveBeenCalledWith('info', { message: 'm' });
  });

  it('passes an allowed warning to the handler', () => {
    const handler = jest.fn();
    new WarningPolicy(['EVAL']).onLog(
      'warn',
      { code: 'EVAL', message: 'm' },
      handler,
    );
    expect(handler.mock.calls).toEqual([
      ['warn', { code: 'EVAL', message: 'm' }],
    ]);
  });

  it('passes a plugin warning allowed by the code its plugin gave it', () => {
    const handler = jest.fn();
    new WarningPolicy(['OWN_CODE']).onLog(
      'warn',
      { code: 'PLUGIN_WARNING', pluginCode: 'OWN_CODE', message: 'm' },
      handler,
    );
    expect(handler.mock.calls).toEqual([
      [
        'warn',
        { code: 'PLUGIN_WARNING', pluginCode: 'OWN_CODE', message: 'm' },
      ],
    ]);
  });

  it('names a failing plugin warning by the code that would allow it', () => {
    expect(() =>
      new WarningPolicy([]).onLog(
        'warn',
        { code: 'PLUGIN_WARNING', pluginCode: 'OWN_CODE', message: 'm' },
        jest.fn(),
      ),
    ).toThrow('OWN_CODE: m');
  });

  it('throws from onwarn on a warning without a code', () => {
    expect(() => new WarningPolicy([]).onwarn({ message: 'm' })).toThrow(
      'warning: m',
    );
  });
});

describe('WarningPolicy.declarationLog', () => {
  it('drops a timing report, which the JS build prints', () => {
    const handler = jest.fn();
    WarningPolicy.declarationLog([])(
      'warn',
      { code: 'PLUGIN_TIMINGS', message: 'm' },
      handler,
    );
    expect(handler.mock.calls).toEqual([]);
  });

  it('passes a plugin warning allowed by the code its plugin gave it', () => {
    const handler = jest.fn();
    WarningPolicy.declarationLog(['OWN_CODE'])(
      'warn',
      { code: 'PLUGIN_WARNING', pluginCode: 'OWN_CODE', message: 'm' },
      handler,
    );
    expect(handler.mock.calls).toEqual([
      [
        'warn',
        { code: 'PLUGIN_WARNING', pluginCode: 'OWN_CODE', message: 'm' },
      ],
    ]);
  });
});

describe('WarningPolicy outcome', () => {
  it('records the failure before it throws', () => {
    const outcome = new BuildOutcome();
    expect(() =>
      new WarningPolicy([], outcome).onLog(
        'warn',
        { code: 'EVAL', message: 'm' },
        jest.fn(),
      ),
    ).toThrow();
    expect(outcome.failed).toBe(true);
  });
});
