type Row = Record<string, unknown>;

/**
 * A referee's duties in the order their bouts were planned: by planned time (`scheduled_at`, none
 * last), then by the bout's code (`match_number_label`, a Pool's `M02` before its `M10`; none last).
 * The one owner of her history's order: the screens group it by Event, Tournament and tier and keep
 * the bouts of a tier as they come. The duties are read page after page by their own id, a random
 * UUID (B11b review, I1), so without this a Pool's bouts listed in no order.
 *
 * Takes the raw `referee_assignments` rows, each with its `matches` embed. A stable sort: two
 * duties of one bout (two roles) stay side by side.
 */
export function dutiesInPlannedOrder<T extends Row>(rows: readonly T[]): T[] {
  return [...rows].sort(
    (a, b) =>
      nullsLast(timeOf(a), timeOf(b), (x, y) => x - y) ||
      nullsLast(codeOf(a), codeOf(b), (x, y) => x.localeCompare(y, 'en', { numeric: true })),
  );
}

const matchOf = (row: Row): Row | null => (row['matches'] as Row | null) ?? null;

function timeOf(row: Row): number | null {
  const at = matchOf(row)?.['scheduled_at'];
  const ms = typeof at === 'string' ? Date.parse(at) : Number.NaN;
  return Number.isFinite(ms) ? ms : null;
}

function codeOf(row: Row): string | null {
  const code = matchOf(row)?.['match_number_label'];
  return typeof code === 'string' && code !== '' ? code : null;
}

function nullsLast<V>(a: V | null, b: V | null, compare: (a: V, b: V) => number): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  return compare(a, b);
}
