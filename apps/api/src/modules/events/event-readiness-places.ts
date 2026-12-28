/**
 * The referee places of the Pools nobody holds (UX U18). Pure: no I/O.
 *
 * "Every Pool has a referee" was true with one person in one of three roles. Which places are empty is
 * the referee board's answer (`emptyPlacesOf`), so the checklist and the board never disagree.
 */
import { emptyPlacesOf } from '../referees/unit-places';
import type { ReadinessRows } from './event-readiness';

export interface PoolPlacesShort {
  /** Pools with at least one empty place. */
  pools: number;
  places: number;
}

type Unit = Parameters<typeof emptyPlacesOf>[0];

export function emptyPoolPlaces(
  poolIds: readonly string[],
  places: readonly (readonly string[])[],
  { matches, refereeAssignments }: Pick<ReadinessRows, 'matches' | 'refereeAssignments'>,
): PoolPlacesShort {
  const slots = places.map((allowedSkillIds, index) => ({ index, allowedSkillIds }));
  const short: PoolPlacesShort = { pools: 0, places: 0 };
  for (const id of poolIds) {
    const bouts = matches.filter((bout) => bout.pool_id === id);
    const boutIds = new Set(bouts.map((bout) => bout.id));
    const duties = refereeAssignments
      .filter((duty) => duty.pool_id === id || (duty.match_id && boutIds.has(duty.match_id)))
      .map((duty, n) => ({ ...duty, id: String(n), status: 'assigned', auto_assigned: false }));
    // The board's Pool holds more; its places ask the id and the status of each bout alone.
    const unit = { id, kind: 'pool', matches: bouts } as unknown as Unit;
    const empty = emptyPlacesOf(unit, slots, duties);
    if (empty === 0) continue;
    short.pools += 1;
    short.places += empty;
  }
  return short;
}
