/** What the conformance suite checks per module, each passing or not. */
const METRICS = [
  'strict',
  'built',
  'files',
  'moduleJson',
  'runtime',
  'exports',
  'types',
  'smoke',
] as const;

/** One check of the conformance suite. */
export type Metric = (typeof METRICS)[number];

/**
 * Whether each check passed for a module:
 *
 * - `strict`: the plugin builds it with the default `typeCheck: "strict"`;
 * - `built`: it builds at all (`warn` when strict fails);
 * - `files`: both builds write the same list of files;
 * - `moduleJson`: both write the same `module.json`, apart from `builder`;
 * - `runtime`: every runtime file is the same, apart from formatting;
 * - `exports`: the JavaScript entries export the same names with the same types;
 * - `types`: the declaration entries and the types entry declare the same;
 * - `smoke`: a Nuxt app with the plugin's build installed builds and answers every route as the
 *   module-builder build does.
 */
export type Scorecard = Readonly<Record<Metric, boolean>>;

/** A module's scorecard against what `expectations.json` records for it. */
export class ScorecardGate {
  /**
   * @param actual - What the run found.
   * @param expected - What the expectation file records.
   */
  public constructor(
    private readonly actual: Scorecard,
    private readonly expected: Scorecard,
  ) {}

  /**
   * The checks recorded as passing that no longer pass: these fail the suite.
   *
   * @returns The regressed checks.
   */
  public regressions(): readonly Metric[] {
    return METRICS.filter(
      (metric) => this.expected[metric] && !this.actual[metric],
    );
  }

  /**
   * The checks that pass but are not recorded as passing yet: `expectations.json` should be raised.
   *
   * @returns The improved checks.
   */
  public improvements(): readonly Metric[] {
    return METRICS.filter(
      (metric) => !this.expected[metric] && this.actual[metric],
    );
  }

  /**
   * A one-line summary, each check as `y` or `n`, marked where it differs from the expectation.
   *
   * @param name - The module's name.
   * @returns The summary.
   */
  public summary(name: string): string {
    const cells = METRICS.map((metric) => {
      const mark = this.actual[metric] ? 'y' : 'n';
      const changed = this.actual[metric] === this.expected[metric] ? '' : '!';
      return `${metric}=${mark}${changed}`;
    });
    return `${name}: ${cells.join(' ')}`;
  }
}

/**
 * The expectations recorded in `expectations.json`: a scorecard per module name.
 *
 * @param text - The file's text.
 * @returns Each module's recorded scorecard.
 * @throws {Error} When an entry is not a scorecard of booleans for every check.
 */
export function parseExpectations(
  text: string,
): ReadonlyMap<string, Scorecard> {
  const parsed: unknown = JSON.parse(text);
  if (typeof parsed !== 'object' || parsed === null) {
    throw new TypeError('expectations.json is not an object');
  }
  return new Map(
    Object.entries(parsed).map(([name, entry]: [string, unknown]) => {
      if (typeof entry !== 'object' || entry === null) {
        throw new TypeError(`expectations.json: ${name} is not an object`);
      }
      const values = new Map<string, unknown>(Object.entries(entry));
      const card = Object.fromEntries(
        METRICS.map((metric) => {
          const value = values.get(metric);
          if (typeof value !== 'boolean') {
            throw new TypeError(
              `expectations.json: ${name}.${metric} is not a boolean`,
            );
          }
          return [metric, value];
        }),
      );
      return [name, { ...UNSET, ...card }];
    }),
  );
}

/** A scorecard with no check passing, which a parsed entry fills in. */
const UNSET: Scorecard = {
  strict: false,
  built: false,
  files: false,
  moduleJson: false,
  runtime: false,
  exports: false,
  types: false,
  smoke: false,
};
