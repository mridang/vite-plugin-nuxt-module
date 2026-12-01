/**
 * Whether a build has failed so far. Rolldown reports the warnings a format raises only after its
 * files are written, and `closeBundle` runs (without the error) after a failed build too: the
 * steps that run after the bundle read this instead, so a failed build leaves no declarations or
 * further builds behind. It describes one build: every build (each rebuild under `--watch`)
 * starts it over.
 */
export class BuildOutcome {
  /** Whether the current build has failed. */
  #failed = false;

  /**
   * Whether the current build has failed.
   *
   * @returns Whether it has.
   */
  public get failed(): boolean {
    return this.#failed;
  }

  /**
   * Records that the current build failed.
   *
   * @returns Nothing.
   */
  public fail(): void {
    this.#failed = true;
  }

  /**
   * Starts a new build, not failed yet.
   *
   * @returns Nothing.
   */
  public reset(): void {
    this.#failed = false;
  }
}
