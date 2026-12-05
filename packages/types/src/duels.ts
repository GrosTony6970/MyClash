/**
 * A team Match fought as a series of duels (docs/HIERARCHY.md, Duel): who fights each duel, and the
 * key a team's card counts under (ruling 1244: the count follows the Fighter inside the series).
 * Types and pure functions, on a subpath: it ships to no page through the package root. The API
 * prices a card here; the pad will (B6).
 */
import { onPisteOf, type OnPiste, type OnPisteRow, type SlotStamp } from './lineups';
import type { ExistingPenaltyForSanction } from './penalties';

/**
 * Who fights duel `duel` for this team: its live rows of that duel, by `onPisteOf`'s rule (the
 * highest turn, so a "Wrong Fighter" fix wins). Null when the team has no row of that duel. A row
 * with no duel (a relay row, a pad of before slice 6) is the pair of no duel.
 */
export function duelPairOf(
  rows: readonly OnPisteRow[],
  teamId: string,
  duel: number,
): OnPiste | null {
  return onPisteOf(
    rows.filter((row) => row.duel === duel),
    teamId,
  );
}

/**
 * The key a team's card counts under on a duel bout (slice 6 plan, call 17): the member's row when
 * its stamp names one, else the number it names; with no stamp (an old pad), the Fighter of its
 * duel (`pair`), by row, else by number; with no pair, duel N is seat N (ruling 1239) while N is
 * one of the team's `size` seats; past them (a nameless team with fewer seats than duels, the
 * extra duel) the duel itself: no number is made up.
 */
export function fighterKeyOf(
  stamp: SlotStamp | null,
  pair: OnPiste | null,
  duel: number,
  size: number,
): string {
  for (const who of [stamp, pair]) {
    if (who === null) continue;
    return who.teamSlotId === null ? `seat:${who.position}` : `slot:${who.teamSlotId}`;
  }
  return duel <= size ? `seat:${duel}` : `duel:${duel}`;
}

/**
 * The ladder of the Fighter `key`: the priors of that key, each with `key` as its `sideId`, so
 * `computePenaltySanction(entry, duelLadder(priors, key), key)` counts that Fighter's offences only.
 * A prior with no key (a pad's priors of before slice 6 sent back) counts for nobody.
 */
export function duelLadder(
  priors: readonly ExistingPenaltyForSanction[],
  key: string,
): ExistingPenaltyForSanction[] {
  return priors
    .filter((prior) => prior.fighterKey === key)
    .map((prior) => ({ ...prior, sideId: key }));
}
