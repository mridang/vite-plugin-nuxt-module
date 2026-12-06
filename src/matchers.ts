const REGEXP_METACHARACTER_PATTERN = /[.*+?^${}()|[\]\\/]/gu;

/** A module specifier matcher: an exact string or a pattern. */
export type Matcher<T = string> = string | RegExp;

/** A list of specifier matchers, each an exact specifier or a pattern. */
export class Matchers {
  /**
   * @param list - The matchers.
   */
  public constructor(private readonly list: readonly Matcher[]) {}

  /**
   * `text` with every regular-expression metacharacter escaped.
   *
   * @param text - Any text.
   * @returns The text, safe to embed in a pattern.
   */
  public static escape(text: string): string {
    return text.replaceAll(REGEXP_METACHARACTER_PATTERN, String.raw`\$&`);
  }

  /**
   * A pattern for a package name and every subpath of it (`lit`, `lit/decorators.js`), but not
   * another package that shares its prefix (`lit-html`).
   *
   * @param name - The package name.
   * @returns The pattern.
   */
  public static forPackage(name: string): RegExp {
    return new RegExp(`^${Matchers.escape(name)}(/|$)`, 'u');
  }

  /**
   * Whether `id` is matched by any of the matchers.
   *
   * @param id - A module specifier.
   * @returns Whether one matches.
   */
  public matches(id: string): boolean {
    return this.list.some((matcher) =>
      typeof matcher === 'string' ? matcher === id : matcher.test(id),
    );
  }
}
