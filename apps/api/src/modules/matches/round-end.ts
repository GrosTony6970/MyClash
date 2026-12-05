import { BadRequestException, ConflictException } from '@nestjs/common';
import {
  chainAllowsLevelEnd,
  type Match,
  type MatchFormatConfig,
  type SeriesPlan,
} from '@myclash/rules';
import { isOver } from '../../common/live-status';
import type { SupabaseService } from '../supabase/supabase.service';
import { BOUT_NOT_STARTED } from './bout-not-started';
import type { ClosedRound } from './closed-round-correction';
import { eventResultsFrozen } from './event-results-frozen';
import { assertScoredAfterLastReset } from './hit-before-reset';
import {
  boutCompleted,
  OLDEST_PRESS_MS,
  placedInTimeline,
  pressedAtServer,
  pressTooOld,
} from './late-press';
import { assertPressedAfterBackInPlay } from './press-before-reopen';
import type { LateRoundPress } from './round-advance';
import { savedRoundPress } from './round-rows';

type Database = SupabaseService['service'];

/**
 * "End round" on time, sent late by a pad (operator, 2026-10-10).
 *
 * With no network the pad closes the round for the leader itself, as it ends a
 * bout (ruling 11), and keeps the tap in its queue with an id, the round it
 * ENDS and its own two times. `ScoringService.endRoundOnTime` is the door: it
 * asks this file first, then judges the round as it does a press of now.
 */
export const ROUND_NOT_OPEN = 'round_not_open';

/**
 * The bout is in another round than the one this press ends: the pad counted
 * the bout another way. The pad holds the press with the rows of its bout
 * behind it, and shows the server's bout.
 */
export const roundNotOpen = (round: number) =>
  new ConflictException({
    message: `Round ${round} is not the open round of the bout`,
    code: ROUND_NOT_OPEN,
  });

/**
 * "Duel lost" (slice 6, call 11): the team that loses the open duel, or both (ruling 1310). It
 * rides on "End round", and closes the duel now, whatever the clock and the board.
 */
export type DuelLoss = 'red' | 'blue' | 'both';

/** "Duel lost" on a bout that is not a series of duels: an old pad, or a format changed. */
export const DUEL_LOST_NOT_DUELS = 'duel_lost_not_duels';

export const duelLostNotDuels = () =>
  new BadRequestException({
    message: 'Only a series of duels has a lost duel',
    code: DUEL_LOST_NOT_DUELS,
  });

/**
 * "Nobody for either team" in the extra duel of a bracket (controller's call, from rulings 1241
 * and 1308): drawn, it leaves the bout with nobody to advance. Refused unless the organiser put a
 * `draw` in that phase's chain. Any member may fight the extra duel; a team with nobody forfeits
 * the Match.
 */
export const DUEL_LOST_BOTH_EXTRA = 'duel_lost_both_extra';

export const duelLostBothExtra = () =>
  new BadRequestException({
    message:
      'The extra duel needs a winner. Any member may fight it; a team with nobody forfeits the Match.',
    code: DUEL_LOST_BOTH_EXTRA,
  });

/** "Duel lost" on a bout that is not a series of duels: a 400, before the bout's state is asked. */
export function assertDuelLossAllowed(lost: DuelLoss | null, plan: SeriesPlan): void {
  if (lost && !plan.duels) throw duelLostNotDuels();
}

/**
 * A drawn extra duel the phase's chain does not allow: a 400. Asked after the bout's state, so a
 * second "nobody" press on an extra duel already closed meets `bout_completed`, not this.
 */
export function assertExtraDuelCanDraw(
  lost: DuelLoss | null,
  plan: SeriesPlan,
  round: number,
  bout: { matchFormat: MatchFormatConfig; match: Pick<Match, 'phaseType' | 'matchNumberLabel'> },
): void {
  if (lost !== 'both') return;
  const { matchFormat, match } = bout;
  const extraDuel = plan.extra && round > plan.rounds;
  const drawAllowed = chainAllowsLevelEnd(matchFormat, match.phaseType, match.matchNumberLabel);
  if (extraDuel && !drawAllowed) throw duelLostBothExtra();
}

/**
 * The audit line of a round's end. A lost duel names the team that lost it, by id: a colour swap
 * (0297) later flips the colours under the line, never the teams.
 */
export function roundEndLine(
  round: number,
  lost: DuelLoss | null,
  sides: { redSideId: string; blueSideId: string },
): string {
  if (!lost) return `round ${round} ended on time`;
  if (lost === 'both')
    return `duel ${round} lost by teams ${sides.redSideId} and ${sides.blueSideId}`;
  return `duel ${round} lost by team ${lost === 'red' ? sides.redSideId : sides.blueSideId}`;
}

/** "Duel lost" on a bout nobody started, or that was reset: the pad starts the duel first. */
export const duelLostBeforeStart = () =>
  new ConflictException({
    message: 'This bout is not started, or it was reset. A duel is lost once it runs.',
    code: BOUT_NOT_STARTED,
  });

/** What the rules below read of the bout. */
export interface RoundEndBout {
  status: string;
  currentRound: number;
  closed: ClosedRound[];
  eventStatus: string;
  /** `matches.back_in_play_at` as it was read: `press-before-reopen.ts` judges it. */
  backInPlayAt: unknown;
}

/** Nothing is left to do, or the round is to be closed at `at`. */
export type LateRoundEnd =
  | { done: { redScore: number; blueScore: number } }
  | { at: string; sequence: number; saved: boolean };

/**
 * Is this the row the bout's timeline ends with? A late "End round" that was
 * cut short wrote its row and nothing after it. A row with something behind it
 * was finished, and a person has put the round back in play since (a Reopen
 * pops the round that decided the series): that round is theirs to end.
 */
async function endsTimeline(db: Database, matchId: string, sequence: number): Promise<boolean> {
  const { data, error } = await db
    .from('match_events')
    .select('sequence')
    .eq('match_id', matchId)
    .order('sequence', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`Could not read the timeline of bout ${matchId}: ${error.message}`);
  return (data as { sequence: number } | null)?.sequence === sequence;
}

/**
 * Does the bout take this late "End round", and where does it go in the
 * timeline? The order of the rules is the one of a late "Start round N+1"
 * (`round-advance.ts`), and for the same reasons:
 *
 *   1. A press the server holds is answered, unless it was cut short (below).
 *      A completed bout has no open round, and nothing is finished on an over
 *      Event.
 *   2. A new one: an over Event refuses it, to everybody. A round already
 *      closed is done, and writes nothing. A completed bout takes none, and a
 *      press older than one day is not applied.
 *   3. A new one from before the bout's last reset is for the fight that was
 *      cancelled. (One the server holds is answered there: the reset's row is
 *      behind its own.) And a new one from before the bout was last put back
 *      in play is for the round as it was before somebody corrected it.
 *   4. A new one: the bout must be in exactly this round.
 *
 * A press the server holds, whose round is still open and whose row is the
 * last of the bout, was cut short after its row: the caller closes the round
 * and writes no second row (`saved`).
 *
 * `sequence`: the one the caller read BEFORE it read `bout` (`nextSequence`,
 * S11). A row written after the bout was read then takes it first, and the
 * insert collides.
 */
export async function placeLateRoundEnd(
  db: Database,
  matchId: string,
  bout: RoundEndBout,
  late: LateRoundPress,
  sequence: number,
): Promise<LateRoundEnd> {
  const asked = { clientUuid: late.clientUuid, matchId, type: 'round_end' } as const;
  const row = await savedRoundPress(db, asked);
  const saved = row !== null;
  const snapshot = bout.closed.find((round) => round.round === late.round);
  const done = { done: { redScore: snapshot?.redScore ?? 0, blueScore: snapshot?.blueScore ?? 0 } };
  const completed = bout.status === 'completed';
  const over = isOver(bout.eventStatus);
  const open = bout.currentRound === late.round && !snapshot && !completed;
  if (row && (!open || over || !(await endsTimeline(db, matchId, row.sequence)))) return done;

  const nowMs = Date.now();
  const pressedMs = pressedAtServer(late, nowMs);
  if (!saved) {
    if (over) throw eventResultsFrozen();
    if (snapshot) return done;
    if (completed) throw boutCompleted();
    if (nowMs - pressedMs > OLDEST_PRESS_MS) throw pressTooOld();
    await assertScoredAfterLastReset(db, matchId, new Date(pressedMs).toISOString());
    assertPressedAfterBackInPlay(matchId, bout.backInPlayAt, pressedMs);
    if (!open) throw roundNotOpen(late.round);
  }
  return { at: await placedInTimeline(db, matchId, pressedMs), sequence, saved };
}
