/**
 * Survivor on the TV, and who is next (slice 4, calls 23 and 27). Pure.
 *
 * The TV counts each hit by the points the server stored on it (`red_score_delta`,
 * `blue_score_delta`), which the scorer's one pricer wrote; the pad prices the same row from its
 * buttons with that pricer (`takenRowOf`), so the two agree (call 23). "Next" is the pad's own
 * proposal (`proposedFresh`) on the server's line-up rows and declared pair.
 */
import type { MatchFormatConfig } from '@myclash/types';
import {
  onPisteOf,
  orderOf,
  placeOneOf,
  proposedFresh,
  type OnPiste,
  type OnPisteRow,
  type SlotStamp,
} from '@myclash/types/lineups';
import {
  pointsTaken,
  survivorInForce,
  usedUpNumbers,
  type SurvivorCue,
  type SwapCounters,
} from '@myclash/types/team-swap';
import { tvPlanOf } from '../tv-plan';
import type { ExchangeRow } from '../types/match-events';
import { bothTeams, inOpenRound, teamIdOf, teamOf, type TvBout, type TvColor } from './bout';
import { duelNextOnTv } from './duel-next';

type Taken = ReturnType<typeof pointsTaken<number | null>>;

/**
 * The points each team side took in the open round, by number (`pointsTaken`, the scorer's own
 * count) on the hits' stored points; null unless both sides are teams and survivor is in force.
 * A side whose roster was not read counts with no size.
 */
export function survivorOnTv(bout: TvBout, exchanges: readonly ExchangeRow[]): Taken | null {
  const format = bout.matchFormat;
  if (!format || !bothTeams(bout) || !survivorInForce(format, { bothTeams: true })) return null;
  const rows = inOpenRound(bout, exchanges).map((row) => ({
    red: row.red_score_delta ?? 0,
    blue: row.blue_score_delta ?? 0,
    redPosition: row.red_position ?? null,
    bluePosition: row.blue_position ?? null,
  }));
  const size = (color: TvColor) => teamOf(bout, color)?.size ?? null;
  return pointsTaken(rows, { red: size('red'), blue: size('blue') });
}

/** The bout's line-up rows; none when not read, or on an API of before slice 4. */
export const lineupRowsOf = (bout: TvBout): OnPisteRow[] =>
  Array.isArray(bout.lineups) ? bout.lineups : [];

/**
 * Each side under survivor, as `swapDue` reads it (the pad's `survivorCueOf`): the points taken on
 * `exchanges`, who is on by `lineups`, and whether the team has names. Null when not under it.
 */
export function survivorCuesOnTv(
  bout: TvBout,
  exchanges: readonly ExchangeRow[],
  lineups: readonly OnPisteRow[],
): SwapCounters['survivor'] {
  const taken = survivorOnTv(bout, exchanges);
  if (taken === null) return null;
  const cue = (color: TvColor): SurvivorCue => {
    const teamId = teamIdOf(bout, color) ?? '';
    return {
      taken: taken[color],
      onPiste: onPisteOf(lineups, teamId)?.position ?? null,
      named: (teamOf(bout, color)?.members.length ?? 0) > 0,
    };
  };
  return { red: cue('red'), blue: cue('blue') };
}

/**
 * Who the tablet will propose at `color`'s next change, as the TV names it: `proposedFresh` past
 * the numbers survivor used up, in the team's declared Order when the pair holds one (slice 5, call
 * 11). Null for a side that is no team, a team with no named member (ruling 723), line-ups or the
 * pair not read, or nobody on yet. A Reserve keeps her number (ruling 1282). A payload with no
 * `orders` key (an API of before slice 5) follows the Slot order.
 *
 * At a round break (`awaitingRoundAdvance`) of a team with an Order, "Start round N" puts place 1
 * on, nobody asked (ruling 1256; the pad's `placeOneOf`): the TV names place 1, unless it is on
 * already (its rows landed before the round's press), when the next change is named as above.
 */
export function nextOnTv(
  bout: TvBout,
  exchanges: readonly ExchangeRow[],
  color: TvColor,
): OnPiste | null {
  const team = teamOf(bout, color);
  const teamId = teamIdOf(bout, color);
  if (!team || team.members.length === 0 || !teamId || !Array.isArray(bout.lineups)) return null;
  if (bout.orders === 'unknown') return null;
  const named = (stamp: SlotStamp | null): OnPiste | null => {
    const member = team.members.find(
      (m) => m.teamSlotId !== null && m.teamSlotId === stamp?.teamSlotId,
    );
    return stamp && { ...stamp, name: member?.name ?? null, removed: false };
  };
  // A series of duels: the next duel's pre-choice (call 28), never the change rule below.
  if (tvPlanOf(bout).duels) return named(duelNextOnTv(bout, color));
  const order = orderOf(bout.orders, teamId);
  if (bout.awaitingRoundAdvance && order) {
    const first = placeOneOf(team, bout.lineups, teamId, order);
    if (onPisteOf(bout.lineups, teamId)?.position !== first.position) return named(first);
  }
  const format: MatchFormatConfig | null | undefined = bout.matchFormat;
  const cues = format ? survivorCuesOnTv(bout, exchanges, bout.lineups) : null;
  const usedUp = format ? (usedUpNumbers(format, cues)?.[color] ?? []) : [];
  return named(proposedFresh(team, bout.lineups, teamId, usedUp, order));
}
