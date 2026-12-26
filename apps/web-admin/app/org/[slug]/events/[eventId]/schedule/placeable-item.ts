/** One bout on a piste's column, as the drop cascade sees it, and the three questions it asks. */
export interface PlaceableItem {
  id: string;
  /** Where the item starts (inclusive), in the caller's unit. */
  at: number;
  /** How long the item lasts, in the same unit. */
  length: number;
  /** It stays where it is. */
  fixed?: boolean;
  /** Of a dropped run: how long the piste rests before it, after the item it follows. */
  pause?: number;
}

export function overlaps(aAt: number, aLength: number, bAt: number, bLength: number): boolean {
  return aAt < bAt + bLength && bAt < aAt + aLength;
}

/**
 * Where a drop at `dropAt` really lands: at `dropAt`, or where the last item
 * that started BEFORE it and is still running there ends.
 *
 * The board draws a bout in whole 5-minute rows and floors, so an 8-minute bout
 * at 10:08 draws on the 10:05 row only and the 10:15 row looks free while the
 * bout runs to 10:16. A drop on 10:15 starts at 10:16: the bout the operator
 * saw above the drop stays above it (operator ruling, 2026-09-19). The cascade
 * used to push such a bout BELOW the dropped one. Items that start at or after
 * `dropAt` are pushed as before.
 */
export function landingAfterRunning(items: readonly PlaceableItem[], dropAt: number): number {
  return items.reduce(
    (landing, it) => (it.at < dropAt && it.at + it.length > landing ? it.at + it.length : landing),
    dropAt,
  );
}

/** The first place at or after `at` where this length overlaps no fixed item. */
export function pastFixed(items: readonly PlaceableItem[], at: number, length: number): number {
  return items
    .filter((it) => it.fixed)
    .sort((a, b) => a.at - b.at)
    .reduce(
      (free, it) => (overlaps(it.at, it.length, free, length) ? it.at + it.length : free),
      at,
    );
}
