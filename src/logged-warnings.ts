import { stripVTControlCharacters } from 'node:util';
import { createLogger } from 'vite';

import { AfterBuildStep, WARNINGS_PLUGIN } from './after-build.js';
import type { BuildOutcome } from './build-outcome.js';
import type { Logger, Plugin, ResolvedConfig } from 'vite';

/** What the warnings plugin shares with the other plugins of its build. */
export interface WarningsApi {
  readonly outcome: BuildOutcome;
}

/**
 * Vite's own warnings (config deprecations, an output option Vite ignores, a chunk-size report) go
 * to its logger, never to Rolldown's `onLog`. {@link logger} records each one (and prints it at the
 * configured `logLevel`); {@link plugin} fails the build on them: those logged while the config
 * resolved at `buildStart`, the rest once the bundle is written, before any step that runs after
 * it. The plugin also carries the build's {@link BuildOutcome}.
 */
export class LoggedWarnings {
  /** The logger that prints, at the level the config sets once it is read. */
  #base: Logger = createLogger();

  /** The resolved config, once Vite has resolved it. */
  #config: ResolvedConfig | undefined;

  /** The warnings logged and not yet failed on. */
  #pending: readonly string[] = [];

  /**
   * @param outcome - Where a failure is recorded.
   */
  public constructor(public readonly outcome: BuildOutcome) {}

  /**
   * The logger that records Vite's warnings.
   *
   * @returns The logger.
   */
  public get logger(): Logger {
    const base = (): Logger => this.#base;
    const record = (message: string): void => {
      this.#pending = [
        ...this.#pending,
        stripVTControlCharacters(message).trim(),
      ];
    };
    return {
      info: (message, options) => base().info(message, options),
      warn: (message, options) => {
        record(message);
        base().warn(message, options);
      },
      warnOnce: (message, options) => {
        record(message);
        base().warnOnce(message, options);
      },
      error: (message, options) => base().error(message, options),
      clearScreen: (type) => base().clearScreen(type),
      hasErrorLogged: (error) => base().hasErrorLogged(error),
      get hasWarned() {
        return base().hasWarned;
      },
    };
  }

  /**
   * The plugin that fails the build on the recorded warnings.
   *
   * @returns The plugin.
   */
  public plugin(): Plugin & { readonly api: WarningsApi } {
    return {
      name: WARNINGS_PLUGIN,
      apply: 'build',
      api: { outcome: this.outcome },
      config: (config) => {
        this.#base = createLogger(config.logLevel, {
          allowClearScreen: config.clearScreen,
        });
      },
      buildStart: {
        order: 'pre',
        handler: () => {
          this.outcome.reset();
          this.check();
        },
      },
      buildEnd: (error) => {
        if (error) {
          this.failed();
        }
      },
      renderError: () => {
        this.failed();
      },
      configResolved: (config) => {
        this.#config = config;
      },
      closeBundle: {
        order: 'pre',
        handler: async () => {
          const config = this.#config;
          if (!config?.build.watch) {
            this.check();
            return;
          }
          await AfterBuildStep.guard(config, WARNINGS_PLUGIN, () => {
            this.check();
          });
        },
      },
    };
  }

  /**
   * Fails the build when warnings were recorded.
   *
   * @returns Nothing.
   * @throws {Error} Listing the warnings, when there are any.
   */
  private check(): void {
    if (this.#pending.length === 0) {
      return;
    }
    const warnings = this.#pending;
    this.#pending = [];
    this.outcome.fail();
    throw new Error(`Vite warned:\n${warnings.join('\n')}`);
  }

  /**
   * Records a failed build and forgets its warnings: the failure is already reported.
   *
   * @returns Nothing.
   */
  private failed(): void {
    this.outcome.fail();
    this.#pending = [];
  }
}
