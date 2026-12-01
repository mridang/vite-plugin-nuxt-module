import { BuildOutcome } from './build-outcome.js';
import { PLUGIN_PREFIX } from './defaults.js';
import { isRecord } from './is-record.js';
import type { Plugin, ResolvedConfig } from 'vite';

/** Name of the plugin that carries a build's outcome (`LoggedWarnings`). */
export const WARNINGS_PLUGIN = `${PLUGIN_PREFIX}:warnings`;

/** The hooks an after-build step owns, which extra options may not set. */
type OwnHooks =
  | 'name'
  | 'apply'
  | 'configResolved'
  | 'buildStart'
  | 'buildEnd'
  | 'renderError'
  | 'closeBundle';

/** Further hooks of an after-build step's plugin. */
export type StepOptions = Omit<Plugin, OwnHooks>;

/** What a step does once the bundle is written. */
export type Step = (config: ResolvedConfig) => void | Promise<void>;

/**
 * A step that runs once the bundle is written (declarations, copies, a further build), skipped
 * when the build failed: `closeBundle` also runs after a failed build, and a step run then would
 * leave a half-built package behind or hide the real error behind its own. The build's outcome
 * comes from the warnings plugin of `nuxtModule()` when the build has one. Steps of one plugin
 * run one after another, never overlapping under `--watch`.
 */
export class AfterBuildStep {
  /** The resolved config, once Vite has resolved it. */
  #config: ResolvedConfig | undefined;

  /** The build's outcome: the warnings plugin's when the build has one, else this step's own. */
  #outcome = new BuildOutcome();

  /** Whether the outcome is this step's own, which it then resets for each build. */
  #own = true;

  /** How many builds have started. */
  #builds = 0;

  /** The previous run of the step, which the next one waits for. */
  #previous: Promise<void> = Promise.resolve();

  /**
   * @param name - The plugin's name.
   * @param step - What runs once the bundle is written.
   * @param options - Further hooks of the plugin.
   */
  public constructor(
    private readonly name: string,
    private readonly step: Step,
    private readonly options: StepOptions = {},
  ) {}

  /**
   * Runs `step`, a `closeBundle` handler, so that a failure fails one build only. Vite's watcher
   * closes each bundle without waiting for it: a rejection there is unhandled and ends `--watch`.
   * Under `--watch` the failure is logged as that rebuild's error instead; a one-shot build still
   * rejects, so `vite build` exits non-zero.
   *
   * @param config - The resolved config.
   * @param name - The plugin's name, for the log.
   * @param step - The handler.
   * @returns Nothing once the handler settled.
   * @throws {Error} The handler's failure, outside `--watch`.
   */
  public static async guard(
    config: Pick<ResolvedConfig, 'build' | 'logger'>,
    name: string,
    step: () => void | Promise<void>,
  ): Promise<void> {
    try {
      await step();
    } catch (error) {
      if (!config.build.watch) {
        throw error;
      }
      const message = error instanceof Error ? error.message : String(error);
      config.logger.error(`[${name}] ${message}`, {
        error: error instanceof Error ? error : undefined,
      });
    }
  }

  /**
   * The plugin that runs the step.
   *
   * @returns The plugin.
   */
  public plugin(): Plugin {
    return {
      ...this.options,
      name: this.name,
      apply: 'build',
      configResolved: (resolved) => {
        this.#config = resolved;
        const api: unknown = resolved.plugins.find(
          (plugin) => plugin.name === WARNINGS_PLUGIN,
        )?.api;
        const shared =
          isRecord(api) && api.outcome instanceof BuildOutcome
            ? api.outcome
            : undefined;
        this.#outcome = shared ?? this.#outcome;
        this.#own = !shared;
      },
      buildStart: {
        order: 'pre',
        handler: () => {
          this.#builds += 1;
          if (this.#own) {
            this.#outcome.reset();
          }
        },
      },
      buildEnd: (error) => {
        if (error) {
          this.#outcome.fail();
        }
      },
      renderError: () => {
        this.#outcome.fail();
      },
      closeBundle: async () => this.close(),
    };
  }

  /**
   * Queues the step for the build just closed, unless that build failed.
   *
   * @returns The queued run, or nothing before the config is resolved.
   */
  private async close(): Promise<void> {
    const config = this.#config;
    if (!config) {
      return;
    }
    const failed = this.#outcome.failed;
    const build = this.#builds;
    const run = async (): Promise<void> => {
      if (failed) {
        return;
      }
      try {
        await this.step(config);
      } catch (error) {
        if (build === this.#builds) {
          this.#outcome.fail();
        }
        throw error;
      }
    };
    const done = this.#previous.then(async () =>
      AfterBuildStep.guard(config, this.name, run),
    );
    this.#previous = done.catch(() => {});
    await done;
  }
}
