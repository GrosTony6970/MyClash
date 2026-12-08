/**
 * A team Match fought as a series of duels (docs/HIERARCHY.md, Duel). Types and pure functions, on
 * a subpath: it ships to no page through the package root, and `@myclash/ui`'s root may not reach
 * it (`TEAM_SHOW_ONLY`, `packages/ui/scripts/check-scan-subpath.mjs`). One owner each, for the API,
 * the pad and the TV:
 * - who fights a duel: its pair (`duelPairOf`), its number (`duelNumberOf`), who fought another
 *   (`foughtIn`), the pre-choice (`duelDefaultOf`): the pad's "Who fights?" and "Wrong Fighter",
 *   the TV's "next";
 * - the key a team's card counts under (`fighterKeyOf`, `duelLadder`; ruling 1244: the count
 *   follows the Fighter inside the series): the API and the pad price a card here;
 * - the closed duels: a stored `rounds_json` read (`closedDuelsOf`; the pad's series, the TV's
 *   strip) and listed with who fought each (`duelListOf`; "who scored", the TV's strip).
 * Which entries "Who fights?" offers (`offeredIn`, call 47) is the pad's, `lib/duel-picker.ts`.
 * The TV's "next" needs no `offeredIn`: `duelDefaultOf` pre-chooses an empty seat only as the
 * duel's own stored pick (step 1), which the pad offered in that duel.
 */
import type { SeriesPlan } from '@myclash/rules/pad';
import {
  holderOf,
  onPisteOf,
  type BoutTeam,
  type OnPiste,
  type OnPisteRow,
  type SlotStamp,
  type TeamOrder,
} from './lineups';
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
 * The number duel `duel` is fought under (ruling 1239): place N's number of the team's Order, else
 * N. An Order holds each of the team's numbers once (0301), so a duel past its places reads N.
 */
export function duelNumberOf(order: TeamOrder | null, duel: number): number {
  return order?.places[duel - 1]?.position ?? duel;
}

/**
 * Who of this team fought another regular duel (ruling 1243: nobody fights twice): by member row,
 * the duel M she fought, for every M of the plan's `rounds` but `duel`, by the pair of M
 * (`duelPairOf`). Empty in the extra duel (`duel > rounds`): every member may fight it, also one who
 * fought (ruling 1308). A number with no member is nobody; a row with no duel is the pair of none.
 */
export function foughtIn(
  rows: readonly OnPisteRow[],
  teamId: string,
  duel: number,
  rounds: number,
): Map<string, number> {
  const fought = new Map<string, number>();
  if (duel > rounds) return fought;
  for (let other = 1; other <= rounds; other += 1) {
    const id = other === duel ? null : (duelPairOf(rows, teamId, other)?.teamSlotId ?? null);
    if (id !== null && !fought.has(id)) fought.set(id, other);
  }
  return fought;
}

/**
 * Who "Who fights?" pre-chooses for duel `duel` (slice 6 plan, calls 28 and 29; rulings 1242,
 * 1243, 1308), in this order: (1) the duel's own pair, when the team has a row of it (a reload,
 * the dialog opened again) and it names a live member or no member (ruling 1282: a member removed
 * since falls through, so her number reads as an empty seat); (2) in the extra duel, nobody: any
 * member may fight it; (3) the holder
 * of the duel's number (`duelNumberOf`, `holderOf`), when she is a member who has not fought;
 * (4) when she fought, the first seat, in the Order's places else by number, whose holder, else
 * whose own member (`seatMemberOf`), has not fought, on her own number; (5) when the number has no member (an empty seat, a seat past the
 * team's size), the first Reserve in roster order who has not fought, on the duel's number, not
 * the leaving Fighter's, and with none step 4's walk (call 46: a Reserve who fought for an absent
 * member leaves her free); (6) else nobody, and the pad offers "Duel lost". `holderOf` names a live
 * member only (a member of `team` now), so a removed member's seat reads as an empty one. The pad's
 * "Who fights?" and "Wrong Fighter" and the TV's "next" ask here.
 */
export function duelDefaultOf(
  team: BoutTeam,
  rows: readonly OnPisteRow[],
  teamId: string,
  duel: number,
  order: TeamOrder | null,
  rounds: number,
): SlotStamp | null {
  const own = duelPairOf(rows, teamId, duel);
  const live = (id: string | null) =>
    id === null || team.members.some((one) => one.teamSlotId === id);
  if (own !== null && live(own.teamSlotId)) {
    return { position: own.position, teamSlotId: own.teamSlotId };
  }
  if (duel > rounds) return null;
  const fought = foughtIn(rows, teamId, duel, rounds);
  const fresh = (who: SlotStamp) => who.teamSlotId !== null && !fought.has(who.teamSlotId);
  const number = duelNumberOf(order, duel);
  const holder = holderOf(team, rows, teamId, number, order);
  const seats = order === null ? range(team.size) : order.places.map((place) => place.position);
  const firstSeated = () =>
    seats
      .flatMap((seat) => [
        holderOf(team, rows, teamId, seat, order),
        seatMemberOf(team, order, seat),
      ])
      .find(fresh) ?? null;
  if (holder.teamSlotId !== null) return fresh(holder) ? holder : firstSeated();
  const reserve = team.members.find(
    (member) => member.position === null && !fought.has(member.teamSlotId),
  );
  return reserve === undefined
    ? firstSeated()
    : { position: number, teamSlotId: reserve.teamSlotId };
}

/**
 * The member a seat belongs to, on its number: the one the Order's place names, else the one in
 * that Slot; none when that member is not on the team now. Step 4's walk asks her when the seat's
 * holder fought: a Reserve who took Anna's number in duel 1 leaves Anna free (call 46).
 */
function seatMemberOf(team: BoutTeam, order: TeamOrder | null, seat: number): SlotStamp {
  const named = order?.places.find((place) => place.position === seat)?.teamSlotId;
  const member = team.members.find((one) =>
    named === undefined ? one.position === seat : one.teamSlotId === named,
  );
  return { position: seat, teamSlotId: member?.teamSlotId ?? null };
}

/** The numbers 1 to `size`. */
function range(size: number): number[] {
  return Array.from({ length: size }, (_, at) => at + 1);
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

/**
 * The closed rounds a stored `rounds_json` holds (the bout's row, the TV payload's `roundsJson`), in
 * order of round: the one reader of a stored row, so the pad and the TV read a closed duel by one
 * rule (slice 6 plan, correction 13). A row whose `round` is no number is left out; a score that is
 * no number reads 0; a winner other than red or blue is nobody; a reason that is no string is none.
 */
export function closedDuelsOf(raw: unknown): ClosedRoundLike[] {
  if (!Array.isArray(raw)) return [];
  const closed: ClosedRoundLike[] = [];
  for (const one of raw as unknown[]) {
    const row = one as Partial<Record<keyof ClosedRoundLike, unknown>> | null;
    if (typeof row?.round !== 'number') continue;
    closed.push({
      round: row.round,
      redScore: typeof row.redScore === 'number' ? row.redScore : 0,
      blueScore: typeof row.blueScore === 'number' ? row.blueScore : 0,
      winnerColor: row.winnerColor === 'red' || row.winnerColor === 'blue' ? row.winnerColor : null,
      endReason: typeof row.endReason === 'string' ? row.endReason : null,
    });
  }
  return closed.sort((a, b) => a.round - b.round);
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
