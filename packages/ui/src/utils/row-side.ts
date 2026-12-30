/** A card, a score correction or a protest row: it names its side by its Fighter's Registration or by its team. */
export interface SideRow {
  registration_id?: string | null;
  team_id?: string | null;
}

/**
 * Is this row (a card, a protest) of this side? A row's side key is its Fighter's Registration,
 * or its team: it names exactly one (0282). A side key is null while the side waits for a
 * Fighter: null is nobody, so it matches no row, and a row that names no side is nobody's. A
 * bare `===` read `null === null` as "this side", and put every team card under both Fighters.
 *
 * The rule of `sideKey` (`@myclash/types/side-key`), written here and not imported: this file
 * ships on every page of the public site, and the import cost that page load more than its budget
 * had left.
 */
export function isRowOfSide(row: SideRow, sideId: string | null): boolean {
  return sideId !== null && (row.registration_id ?? row.team_id ?? null) === sideId;
}

/**
 * Is this side key the reader's own? The "this is you" test of the personal Tournament page, one
 * owner for its tables and its bracket. A key is a Registration id or a team id; a reader with no
 * side has none (null), and an empty string is no id, so two empty ids are not one side.
 */
export function isOwnSide(
  rowSideId: string | null | undefined,
  ownSideId: string | null | undefined,
): boolean {
  return !!ownSideId && rowSideId === ownSideId;
}

/**
 * Whose row this is (a card, a protest): red's, blue's, or neither. `redSideId` and `blueSideId`
 * are the bout's side keys (a Registration id or a team id), as `isRowOfSide` reads them.
 */
export function rowSide(
  row: SideRow,
  redSideId: string | null,
  blueSideId: string | null,
): 'red' | 'blue' | null {
  if (isRowOfSide(row, redSideId)) return 'red';
  return isRowOfSide(row, blueSideId) ? 'blue' : null;
}
