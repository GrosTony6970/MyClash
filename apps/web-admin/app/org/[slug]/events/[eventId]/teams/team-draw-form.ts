/**
 * "Draw teams"' form (slice 5): the list in the order shown (by rating, then changed by drag or by
 * "Move up" / "Move down"), who is ticked, and how the draw deals. Pure: the dialog holds it.
 */
export interface DrawForm {
  /** Every Person of the list, in the order shown. */
  order: string[];
  ticked: ReadonlySet<string>;
  mode: 'order' | 'random';
}

/** `order` with the Person at `from` moved to `to`; the same list for a place out of range. */
export function moved(order: readonly string[], from: number, to: number): string[] {
  const next = [...order];
  if (from < 0 || from >= next.length || to < 0 || to >= next.length) return next;
  const [person] = next.splice(from, 1);
  next.splice(to, 0, person!);
  return next;
}

/** What the draw sends: the ticked Persons, in the order shown. */
export function sentIds(form: DrawForm): string[] {
  return form.order.filter((personId) => form.ticked.has(personId));
}

/**
 * How many whole teams the ticked make, and how many stay out (the last of the order, or of the
 * shuffle). No team size: no team, everyone out.
 */
export function previewOf(
  form: DrawForm,
  size: number | null,
): { teams: number; leftOver: number } {
  const ticked = sentIds(form).length;
  if (size === null || size < 1) return { teams: 0, leftOver: ticked };
  const teams = Math.floor(ticked / size);
  return { teams, leftOver: ticked - teams * size };
}
