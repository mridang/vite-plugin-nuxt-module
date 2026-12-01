import type { TypeCheck } from '../defaults.js';

/** Where a relaxed type check (`typeCheck: "warn"`) reports what it finds. */
export type TypeCheckWarn = (message: string) => void;

/** Reports a failed type check the way the `typeCheck` mode asks. */
export class TypeCheckReport {
  /**
   * @param mode - The `typeCheck` mode.
   * @param warn - Where `warn` reports (default the console).
   */
  public constructor(
    private readonly mode: TypeCheck,
    private readonly warn: TypeCheckWarn = TypeCheckReport.consoleWarn,
  ) {}

  /**
   * Reports `message`: `strict` throws it, `warn` hands it on and lets the build go on. `off`
   * never gets here: the check does not run.
   *
   * @param message - What the check found.
   * @returns Nothing, outside `strict`.
   * @throws {Error} The message, under `strict`.
   */
  public report(message: string): void {
    if (this.mode === 'strict') {
      throw new Error(message);
    }
    this.warn(`${message}\n(reported only: typeCheck is "${this.mode}")`);
  }

  /**
   * The default reporter: the console, where a build prints what it reports.
   *
   * @param message - What the check found.
   * @returns Nothing.
   */
  private static consoleWarn(this: void, message: string): void {
    console.warn(message);
  }
}
