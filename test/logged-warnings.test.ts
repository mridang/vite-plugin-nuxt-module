import { describe, expect, it, jest } from '@jest/globals';

import { WARNINGS_PLUGIN } from '../src/after-build.js';
import { BuildOutcome } from '../src/build-outcome.js';
import { LoggedWarnings } from '../src/logged-warnings.js';
import { call, callAsync } from './utils/hooks.js';

describe('LoggedWarnings', () => {
  it('fails the build on a warning Vite logged while resolving the config', () => {
    const outcome = new BuildOutcome();
    const logged = new LoggedWarnings(outcome);
    const customLogger = logged.logger;
    const plugin = logged.plugin();
    call(plugin.config, { logLevel: 'silent' });
    customLogger.warn(
      "\u001B[33mYou've set rolldownOptions.output.output\u001B[39m",
    );
    expect(() => call(plugin.buildStart)).toThrow(
      "Vite warned:\nYou've set rolldownOptions.output.output",
    );
    expect(outcome.failed).toBe(true);
  });

  it('fails the build on a warning logged during the build, before the steps after it', async () => {
    const logged = new LoggedWarnings(new BuildOutcome());
    const customLogger = logged.logger;
    const plugin = logged.plugin();
    call(plugin.config, { logLevel: 'silent' });
    customLogger.warnOnce('chunk is large');
    await expect(callAsync(plugin.closeBundle)).rejects.toThrow(
      'Vite warned:\nchunk is large',
    );
  });

  it('starts every build (a rebuild under --watch) as not failed', () => {
    const outcome = new BuildOutcome();
    const plugin = new LoggedWarnings(outcome).plugin();
    call(plugin.config, { logLevel: 'silent' });
    call(plugin.buildEnd, new Error('eval'));
    call(plugin.buildStart);
    expect(outcome.failed).toBe(false);
  });

  it('drops the warnings a failed build logged instead of failing the next one on them', () => {
    const logged = new LoggedWarnings(new BuildOutcome());
    const customLogger = logged.logger;
    const plugin = logged.plugin();
    call(plugin.config, { logLevel: 'silent' });
    customLogger.warn('stale');
    call(plugin.renderError, new Error('x'));
    expect(() => call(plugin.buildStart)).not.toThrow();
  });

  it('logs a warning logged during a rebuild under --watch instead of throwing', async () => {
    const error = jest.fn();
    const logged = new LoggedWarnings(new BuildOutcome());
    const customLogger = logged.logger;
    const plugin = logged.plugin();
    call(plugin.config, { logLevel: 'silent' });
    call(plugin.configResolved, { build: { watch: {} }, logger: { error } });
    customLogger.warn('chunk is large');
    await expect(callAsync(plugin.closeBundle)).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledWith(
      `[${WARNINGS_PLUGIN}] Vite warned:\nchunk is large`,
      expect.anything(),
    );
  });

  it('passes a build that logged no warning', () => {
    const logged = new LoggedWarnings(new BuildOutcome());
    const customLogger = logged.logger;
    const plugin = logged.plugin();
    call(plugin.config, { logLevel: 'silent' });
    customLogger.info('built');
    expect(() => call(plugin.closeBundle)).not.toThrow();
  });
});
