/** Whether the name contains the text, case-insensitive; a missing name is empty. */
export function contains(value: string | null | undefined, filter: string) {
  return (value ?? '').toLocaleLowerCase().includes(filter.toLocaleLowerCase());
}

/**
 * The items whose name contains the text, case-insensitive. A name that is exactly the text wins
 * over longer names that merely contain it ("Grace Hopper" vs "Grace Hopperton"); two with that
 * same exact name stay a list. The one owner of this rule, for fighters, teams, team members and
 * referees.
 */
export function namedBest<T>(
  items: T[],
  nameOf: (item: T) => string | null | undefined,
  text: string,
) {
  const wanted = text.trim();
  if (!wanted) return [];
  const found = items.filter((item) => contains(nameOf(item), wanted));
  const exact = found.filter(
    (item) => (nameOf(item) ?? '').trim().toLocaleLowerCase() === wanted.toLocaleLowerCase(),
  );
  return exact.length > 0 ? exact : found;
}
