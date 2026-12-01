/** Orders text the same way on every machine, whatever its locale. */
const COLLATOR = new Intl.Collator('en');

/**
 * Compares two strings for sorting, by a fixed locale.
 *
 * @param a - The first string.
 * @param b - The second string.
 * @returns A negative number, zero or a positive number, as `Array#toSorted` expects.
 */
export function compareText(a: string, b: string): number {
  return COLLATOR.compare(a, b);
}
