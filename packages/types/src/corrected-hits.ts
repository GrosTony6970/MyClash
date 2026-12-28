/**
 * A corrected hit. A correction voids the old row and writes a new one, with the last sequence, the time of the
 * correction and no clock. The new row names the old one, so its place can be found again (ruling 1970).
 *
 * On its own subpath and off the root barrel: `packages/ui` ships it on every page, so it stays a few lines.
 */
export interface CorrectableRow {
  id: string;
  corrected_exchange_id?: string | null;
}

/** The chain of a row, its first version first, the row itself last. A missing link ends it, and so does a circle. */
export function versionsOf<Row extends CorrectableRow>(
  row: Row,
  byId: ReadonlyMap<string, Row>,
): Row[] {
  const versions = [row];
  for (;;) {
    const before = byId.get(versions[0]!.corrected_exchange_id ?? '');
    if (!before || versions.includes(before)) return versions;
    versions.unshift(before);
  }
}

/**
 * Each row with the place of its first version: `placeOf` says which fields make a place. Give it the voided rows
 * too: they are the links of the chains.
 */
export function inTheirPlace<Row extends CorrectableRow, Place extends Partial<Row>>(
  rows: readonly Row[],
  placeOf: (root: Row) => Place,
): (Row & Place)[] {
  const byId = new Map(rows.map((row) => [row.id, row]));
  return rows.map((row) => ({ ...row, ...placeOf(versionsOf(row, byId)[0]!) }));
}
