import { BuildOutcome } from './build-outcome.js';

/** The parts of a bundler log or warning the warning policy reads. */
export interface BuildLog {
  readonly code?: string;
  /** A plugin warning's own code: the bundler files the log itself under `PLUGIN_WARNING`. */
  readonly pluginCode?: unknown;
  readonly id?: string;
  readonly message: string;
}

/** Log codes that are reports, not problems: never a failure. */
const REPORT_CODES: ReadonlySet<string> = new Set(['PLUGIN_TIMINGS']);

/** A bundler's `onLog` handler. */
type LogHandler = <L extends string, T extends BuildLog>(
  level: L,
  log: T,
  handler: (level: L, log: T) => void,
) => void;

/**
 * The warnings-as-errors policy of the module build: every warning fails it, except reports and
 * the allowed codes. Both hooks are needed: some warnings (`EMPTY_IMPORT_META`, raised while a
 * format renders) never reach `onwarn`. A failure is recorded in the build's outcome.
 */
export class WarningPolicy {
  /**
   * @param allow - The warning codes tolerated.
   * @param outcome - Where a failure is recorded.
   */
  public constructor(
    private readonly allow: readonly string[],
    private readonly outcome: BuildOutcome = new BuildOutcome(),
  ) {}

  /**
   * Whether `code` is a report or listed in `allow`.
   *
   * @param code - A log code.
   * @param allow - The tolerated codes.
   * @returns Whether it is allowed.
   */
  public static isAllowed(
    code: string | undefined,
    allow: readonly string[],
  ): boolean {
    return (
      code !== undefined && (REPORT_CODES.has(code) || allow.includes(code))
    );
  }

  /**
   * The policy of a declaration pass, a Rolldown build run after the JS one: the JS build's, except
   * that a timing report, the JS build's to print, is dropped.
   *
   * @param allow - The warning codes tolerated.
   * @returns The pass's `onLog` handler.
   */
  public static declarationLog(allow: readonly string[]): LogHandler {
    const policy = new WarningPolicy(allow);
    return (level, log, handler) => {
      if (log.code && REPORT_CODES.has(log.code)) {
        return;
      }
      policy.onLog(level, log, handler);
    };
  }

  /**
   * Rolldown's `onLog`: fails on a warning that is not allowed, else passes the log on.
   *
   * @param level - The log level.
   * @param log - The log.
   * @param handler - The default handler.
   * @returns Nothing.
   * @throws {Error} When the log is a warning that is not allowed.
   */
  public readonly onLog: LogHandler = (level, log, handler) => {
    if (level === 'warn' && !this.allows(log)) {
      this.fail(log);
    }
    handler(level, log);
  };

  /**
   * Rolldown's `onwarn`: fails on a warning that is not allowed.
   *
   * @param warning - The warning.
   * @returns Nothing.
   * @throws {Error} When it is not allowed.
   */
  public readonly onwarn = (warning: BuildLog): void => {
    if (!this.allows(warning)) {
      this.fail(warning);
    }
  };

  /**
   * Whether a log is allowed by its code, or a plugin warning by the code its plugin gave it.
   *
   * @param log - The log.
   * @returns Whether it is allowed.
   */
  private allows(log: BuildLog): boolean {
    return (
      WarningPolicy.isAllowed(log.code, this.allow) ||
      (typeof log.pluginCode === 'string' &&
        WarningPolicy.isAllowed(log.pluginCode, this.allow))
    );
  }

  /**
   * Records the failure and throws the error a disallowed warning fails the build with, named by
   * the code that would allow it.
   *
   * @param log - The warning.
   * @returns Never.
   * @throws {Error} Always.
   */
  private fail(log: BuildLog): never {
    this.outcome.fail();
    const code = typeof log.pluginCode === 'string' ? log.pluginCode : log.code;
    throw new Error(`${code ?? 'warning'}: ${log.message}`);
  }
}
