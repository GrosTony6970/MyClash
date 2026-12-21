type Row = Record<string, unknown>;

/**
 * The bouts of a referee in the order they were planned: by planned time (`scheduled_at`, none
 * last), then by the bout's code (`match_number_label`, a Pool's `M02` before its `M10`; none last).
 * The one owner of her history's order: the screens group it by Event, Tournament and tier and keep
 * the bouts of a tier as they come. The bouts are read page after page by their id, a random
 * UUID (B11b review, I1), so without this a Pool's bouts listed in no order.
 *
 * Takes who refereed which bout (`refereesOfBouts`). A stable sort: two roles on one bout stay side
 * by side.
 */
export function dutiesInPlannedOrder<T extends { bout: Row }>(refereed: readonly T[]): T[] {
  return [...refereed].sort(
    ({ bout: a }, { bout: b }) =>
      nullsLast(timeOf(a), timeOf(b), (x, y) => x - y) ||
      nullsLast(codeOf(a), codeOf(b), (x, y) => x.localeCompare(y, 'en', { numeric: true })),
  );
}

function timeOf(bout: Row): number | null {
  const at = bout['scheduled_at'];
  const ms = typeof at === 'string' ? Date.parse(at) : Number.NaN;
  return Number.isFinite(ms) ? ms : null;
}

function codeOf(bout: Row): string | null {
  const code = bout['match_number_label'];
  return typeof code === 'string' && code !== '' ? code : null;
}

function nullsLast<V>(a: V | null, b: V | null, compare: (a: V, b: V) => number): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  return compare(a, b);
}
