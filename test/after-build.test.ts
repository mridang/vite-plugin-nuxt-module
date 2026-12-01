import { describe, expect, it, jest } from '@jest/globals';

import { AfterBuildStep, WARNINGS_PLUGIN } from '../src/after-build.js';
import { BuildOutcome } from '../src/build-outcome.js';
import { call, callAsync } from './utils/hooks.js';
import type { ResolvedConfig } from 'vite';

describe('AfterBuildStep', () => {
  const outcomeOf = (failed: boolean): BuildOutcome => {
    const outcome = new BuildOutcome();
    if (failed) {
      outcome.fail();
    }
    return outcome;
  };
  const resolved = (failed: boolean) => ({
    plugins: [{ name: WARNINGS_PLUGIN, api: { outcome: outcomeOf(failed) } }],
  });

  it('runs the step once the bundle is written', async () => {
    const step = jest.fn<(config: ResolvedConfig) => void>();
    const plugin = new AfterBuildStep('x', step).plugin();
    const config = resolved(false);
    call(plugin.configResolved, config);
    await expect(callAsync(plugin.closeBundle)).resolves.toBeUndefined();
    expect(step.mock.calls).toEqual([[config]]);
  });

  it("skips the step when the build's warning policy failed it", async () => {
    const step = jest.fn<(config: ResolvedConfig) => void>();
    const plugin = new AfterBuildStep('x', step).plugin();
    call(plugin.configResolved, resolved(true));
    await expect(callAsync(plugin.closeBundle)).resolves.toBeUndefined();
    expect(step.mock.calls).toEqual([]);
  });

  it('runs the step again after a failed build is followed by one that succeeds', async () => {
    const step = jest.fn<(config: ResolvedConfig) => void>();
    const plugin = new AfterBuildStep('x', step).plugin();
    const config = { plugins: [] };
    call(plugin.configResolved, config);
    call(plugin.buildStart);
    call(plugin.buildEnd, new Error('x'));
    await expect(callAsync(plugin.closeBundle)).resolves.toBeUndefined();
    call(plugin.buildStart);
    call(plugin.buildEnd);
    await expect(callAsync(plugin.closeBundle)).resolves.toBeUndefined();
    expect(step.mock.calls).toEqual([[config]]);
  });

  it('rejects with a failing step in a one-shot build', async () => {
    const plugin = new AfterBuildStep('x', () => {
      throw new Error('TS2322');
    }).plugin();
    call(plugin.configResolved, { build: {}, plugins: [] });
    await expect(callAsync(plugin.closeBundle)).rejects.toThrow('TS2322');
  });

  it("logs a failing step's error under --watch instead of rejecting", async () => {
    const error = jest.fn();
    const plugin = new AfterBuildStep('x', () => {
      throw new Error('TS2322');
    }).plugin();
    call(plugin.configResolved, {
      build: { watch: {} },
      logger: { error },
      plugins: [],
    });
    await expect(callAsync(plugin.closeBundle)).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledWith('[x] TS2322', expect.anything());
  });

  it('skips the steps after a step that failed', async () => {
    const outcome = new BuildOutcome();
    const step = jest.fn<(config: ResolvedConfig) => void>();
    const first = new AfterBuildStep('first', () => {
      throw new Error('x');
    }).plugin();
    const second = new AfterBuildStep('second', step).plugin();
    for (const plugin of [first, second]) {
      call(plugin.configResolved, {
        build: { watch: {} },
        logger: { error: () => {} },
        plugins: [{ name: WARNINGS_PLUGIN, api: { outcome } }],
      });
    }
    await expect(callAsync(first.closeBundle)).resolves.toBeUndefined();
    await expect(callAsync(second.closeBundle)).resolves.toBeUndefined();
    expect(step.mock.calls).toEqual([]);
  });

  it.each([
    ['buildEnd', new Error('x')],
    ['renderError', new Error('x')],
  ])('skips the step after %s reports an error', async (hook, error) => {
    const step = jest.fn<(config: ResolvedConfig) => void>();
    const plugin = new AfterBuildStep('x', step).plugin();
    call(plugin.configResolved, { plugins: [] });
    call(hook === 'buildEnd' ? plugin.buildEnd : plugin.renderError, error);
    await expect(callAsync(plugin.closeBundle)).resolves.toBeUndefined();
    expect(step.mock.calls).toEqual([]);
  });
});
