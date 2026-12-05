/**
 * A team Match fought as a series of duels (docs/HIERARCHY.md, Duel): who fights each duel, and the
 * key a team's card counts under (ruling 1244: the count follows the Fighter inside the series).
 * Types and pure functions, on a subpath: it ships to no page through the package root. The API
 * prices a card here, and lists the duels "who scored" sends; the pad will price (B6), the TV list
 * (B8).
 */
import type { SeriesPlan } from '@myclash/rules/pad';
import { onPisteOf, type OnPiste, type OnPisteRow, type SlotStamp } from './lineups';
import type { ExistingPenaltyForSanction } from './penalties';
import type { BoutDuel, DuelSide } from './public-team';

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
 * one of the team's `size` seats and one of the plan's `rounds` regular duels; past the seats (a
 * nameless team with fewer seats than duels) and in the extra duel, whatever the seats, the duel
 * itself: no number is made up (`duelListOf` shows none there).
 */
export function fighterKeyOf(
  stamp: SlotStamp | null,
  pair: OnPiste | null,
  duel: number,
  seats: { size: number; rounds: number },
): string {
  for (const who of [stamp, pair]) {
    if (who === null) continue;
    return who.teamSlotId === null ? `seat:${who.position}` : `slot:${who.teamSlotId}`;
  }
  return duel <= seats.size && duel <= seats.rounds ? `seat:${duel}` : `duel:${duel}`;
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

/** A closed duel, as `matches.rounds_json` holds it (the snapshot taken when it closed). */
export interface ClosedRoundLike {
  round: number;
  redScore: number;
  blueScore: number;
  winnerColor: 'red' | 'blue' | null;
  endReason?: string | null;
}

/** A team side of the bout: its id and its seats (`teams.size`). Null: no team the reader knows. */
export type DuelTeam = { id: string; size: number } | null;

/**
 * The closed duels of a series of duels, in order (slice 6 plan, call 23): the running one is the
 * board, not the list. Each side's Fighter is the pair of the duel (`duelPairOf`); a side with no
 * pair is seat N while N is one of its seats (rulings 723, 1239), and has no number past them and
 * in the extra duel (call 17). Never an id (call 18). The board and the winner are the snapshot's;
 * a duel ended by "Duel lost" (ruling 1243) is lost by the side that did not win it, by both when
 * neither did.
 */
export function duelListOf(
  closed: readonly ClosedRoundLike[],
  rows: readonly OnPisteRow[],
  teams: { red: DuelTeam; blue: DuelTeam },
  plan: SeriesPlan,
): BoutDuel[] {
  return [...closed]
    .sort((a, b) => a.round - b.round)
    .map(({ round: duel, redScore, blueScore, winnerColor, endReason }) => {
      const extra = duel > plan.rounds;
      const sideOf = (team: DuelTeam): DuelSide | null => {
        if (team === null) return null;
        const pair = duelPairOf(rows, team.id, duel);
        if (pair !== null)
          return { name: pair.name, position: pair.position, removed: pair.removed };
        const seat = !extra && duel <= team.size ? duel : null;
        return { name: null, position: seat, removed: false };
      };
      const lostBy = winnerColor === null ? 'both' : winnerColor === 'red' ? 'blue' : 'red';
      return {
        duel,
        red: sideOf(teams.red),
        blue: sideOf(teams.blue),
        redScore,
        blueScore,
        winner: winnerColor,
        lost: endReason === 'duel_lost' ? lostBy : null,
        extra,
      };
    });
}
