/**
 * bout-flow.ts — the cumulative score of a bout, event by event.
 *
 * Turns the same exchange + penalty rows the unified timeline renders into a
 * step series: after every event, what did the scoreboard read? That is the
 * whole feature — the timeline says WHAT happened, this says HOW THE LEAD MOVED.
 *
 * The hard requirement is that the LAST point equals the score the surface
 * prints beside the chart. Summing `red_score_delta`/`blue_score_delta` does NOT
 * give that in three shipped configurations, so this module CALLS the engine's
 * transform — `applyScoringDirection` — rather than summing the raw deltas:
 *
 *   - `reverse_zero_loses` scores DOWN from the point cap (a side hitting 0
 *     loses), so the running total is `pointCap − opponentEarned`.
 *   - A pool bout that reaches the double cap has its board WIPED, as a loss for
 *     both or as a draw: the points earned are gone, and what the cards cost stays.
 *   - In a best-of match `matches.red_score` holds the OPEN round only.
 *
 * The order of operations (earn → direction → penalties) is `recomputeMatchScore`'s.
 * The direction step used to be a hand-written copy of `computeMatchFormatScore`'s
 * two lines, which is what `@myclash/rules` exists to stop; it is now the same
 * function both call.
 *
 * Pure: no React, no I/O. Numbering is delegated to `ascendingWithNumbers` so
 * the chart's x-axis and the timeline's `#N` are the same number by
 * construction.
 */

import {
  applyScoringDirection,
  getEffectiveMaxDoubles,
  survivorInForce,
  type MatchFormatConfig,
  type PhaseType,
} from '@myclash/types';
import { ascendingWithNumbers } from './exchange-timeline';
import { resolveAxis, summarise } from './bout-flow-summary';
import { rowSide } from './row-side';
import { foldPauses, type BoutFlowPause } from './bout-flow-clock';
import type {
  ClockEvent,
  ExchangeRow,
  MatchScoreCorrection,
  Penalty,
  PenaltyCard,
} from '../types/match-events';

export type { BoutFlowPause } from './bout-flow-clock';

/** One event's worth of the running score. */
export interface BoutFlowPoint {
  /** Shared timeline number — the `#N` the EVENTS list shows. 0 is the origin. */
  number: number;
  /** Match-clock position (accumulated ACTIVE ms). Null on pre-0095 rows. */
  elapsedMs: number | null;
  /** Score after this event. Always what the scoreboard would read. */
  red: number;
  blue: number;
  kind: 'exchange' | 'penalty' | 'correction' | 'origin';
  /** Side the event belongs to — the scorer, or the carded fighter. */
  side: 'red' | 'blue' | null;
  card: PenaltyCard | null;
  isDouble: boolean;
}

export interface BoutFlowSeries {
  points: BoutFlowPoint[];
  /**
   * Resolved, not requested: 'time' needs a clock reading on every event and at
   * least two distinct ones. Rows predating migration 0095 have no
   * `clock_time_ms` at all, so this degrades instead of drawing them at x=0.
   */
  xAxis: 'time' | 'index';
  pauses: BoutFlowPause[];
  /** Times the lead changed hands (ties are not a change, regaining is). */
  leadChanges: number;
  /** Longest unbroken run of points by one side. */
  longestRun: { side: 'red' | 'blue'; points: number } | null;
  doubles: number;
  /** The double cap for this phase, when one applies. Drives the doubles chip. */
  maxDoubles: number | null;
  /** True when the double cap ended the bout as a loss for BOTH. A draw on it is wiped too, and is no loss. */
  doubleLoss: boolean;
  /** The score that ends the bout — drawn as the chart's ceiling. Null in a venues bout: no cap. */
  pointCap: number | null;
  /** True when the bout scores DOWN from the cap, so the ceiling is the floor. */
  reverse: boolean;
}

/** A `match_events` clock row, as `GET /matches/:id/clock` returns them. */
export type BoutFlowClockEvent = ClockEvent;

export interface BuildBoutFlowArgs {
  exchanges: ExchangeRow[];
  penalties: Penalty[];
  /** The score corrections: a chart without them does not end on the score of its bout. */
  corrections: MatchScoreCorrection[];
  /** Each side's key: its Registration id or its team id, null while not known. */
  redSideId: string | null;
  blueSideId: string | null;
  matchFormat: MatchFormatConfig;
  /** The bout's phase: the double cap holds in Pools and Swiss only. Unknown reads as none. */
  phaseType: PhaseType | null | undefined;
  /** Why the DRAWN round ended: `roundEndReason` in a bout of rounds, `matches.end_reason` in any other. */
  endReason?: string | null;
  /**
   * The bout runs rounds (`runsRounds` of its plan: a best-of above 1, or any series of duels, even
   * of one): only the open round is drawn. Required, so a caller cannot leave it out and chart
   * every duel against the open duel's numerals (review B8 I3); a bout of one round passes false.
   */
  roundsRun: boolean;
  currentRound?: number;
  /** Omit to draw no pause markers (surfaces without the clock endpoint). */
  clockEvents?: BoutFlowClockEvent[];
}

/** Sortable shape `ascendingWithNumbers` needs, plus what we score from. */
interface FlowDraft {
  occurredAt: string;
  seq: number;
  kind: 'exchange' | 'penalty' | 'correction';
  round: number;
  elapsedMs: number | null;
  /** Points EARNED this event, before the direction transform. */
  redEarned: number;
  blueEarned: number;
  /** Penalty adjustment, applied AFTER the direction transform. */
  redPenalty: number;
  bluePenalty: number;
  /** The points of a score correction: after the direction too, and wiped by the double cap. */
  redCorrected: number;
  blueCorrected: number;
  side: 'red' | 'blue' | null;
  card: PenaltyCard | null;
  isDouble: boolean;
}

/**
 * Per-side earnings for one exchange.
 *
 * `scoreDelta`/`defenderDelta` arrive already netted for the tournament's
 * afterblow mode (the API nets them at write time and again when listing), so
 * there is deliberately NO afterblow arithmetic here — doing it a second time
 * would double-deduct. Doubles and no-exchanges earn nothing, exactly as
 * `computeDeltas` and `computeMatchFormatScore` agree they do.
 */
function exchangeEarnings(e: ExchangeRow): { red: number; blue: number } {
  if (e.type === 'double' || e.type === 'no_exchange') return { red: 0, blue: 0 };
  const striker = e.scoringSide;
  if (!striker) return { red: 0, blue: 0 };
  const strikerPts = e.scoreDelta ?? 0;
  const defenderPts = e.defenderDelta ?? 0;
  return striker === 'red'
    ? { red: strikerPts, blue: defenderPts }
    : { red: defenderPts, blue: strikerPts };
}

/** The points of an event that no card and no correction gave. */
const NO_ADJUSTMENT = { redPenalty: 0, bluePenalty: 0, redCorrected: 0, blueCorrected: 0 };
/** What the running score adds up. */
const SUMMED = [
  'redEarned',
  'blueEarned',
  'redPenalty',
  'bluePenalty',
  'redCorrected',
  'blueCorrected',
] as const;

function exchangeDrafts(exchanges: ExchangeRow[]) {
  return exchanges
    .filter((e) => !e.voided)
    .map((e): FlowDraft => {
      const earned = exchangeEarnings(e);
      return {
        occurredAt: e.occurredAt,
        seq: e.sequence,
        kind: 'exchange',
        round: e.round_number ?? 1,
        elapsedMs: e.clockTimeMs ?? null,
        redEarned: earned.red,
        blueEarned: earned.blue,
        ...NO_ADJUSTMENT,
        side: e.scoringSide ?? null,
        card: null,
        isDouble: e.type === 'double',
      };
    });
}

/** A card has a round, as a hit has (migration 0191): one written before it counts in round 1. */
function penaltyDrafts(penalties: Penalty[], redSideId: string | null, blueSideId: string | null) {
  return penalties
    .filter((p) => !p.voided)
    .map((p): FlowDraft => {
      const side = rowSide(p, redSideId, blueSideId);
      const delta = p.score_delta ?? 0;
      return {
        occurredAt: p.occurred_at ?? '',
        seq: p.sequence,
        kind: 'penalty',
        round: p.round_number ?? 1,
        elapsedMs: p.clock_time_ms ?? null,
        redEarned: 0,
        blueEarned: 0,
        ...NO_ADJUSTMENT,
        redPenalty: side === 'red' ? delta : 0,
        bluePenalty: side === 'blue' ? delta : 0,
        side,
        card: p.card,
        isDouble: false,
      };
    });
}

/** The score corrections of the bout, each in its round, as a card is. */
function correctionDrafts(
  corrections: MatchScoreCorrection[],
  redSideId: string | null,
  blueSideId: string | null,
) {
  return corrections
    .filter((c) => !c.voided)
    .map((c): FlowDraft => {
      const side = rowSide(c, redSideId, blueSideId);
      return {
        occurredAt: c.occurred_at,
        seq: c.sequence,
        kind: 'correction',
        round: c.round_number ?? 1,
        elapsedMs: c.clock_time_ms,
        redEarned: 0,
        blueEarned: 0,
        ...NO_ADJUSTMENT,
        redCorrected: side === 'red' ? c.points : 0,
        blueCorrected: side === 'blue' ? c.points : 0,
        side,
        card: null,
        isDouble: false,
      };
    });
}

/**
 * Run the drafts up into scores, applying the direction on the way. `wiped`: the double cap took the
 * hits off the board. The board is wiped from the last double on, which is not always the last row:
 * a finished bout still takes a card. With no double yet (the end of the bout can arrive first), its last
 * row alone. The cards count, as the scorer adds them after the wipe; a score correction is wiped
 * with the hits (`doublesLimitWipes`, `@myclash/rules`).
 */
function accumulate(
  ordered: (FlowDraft & { number: number })[],
  matchFormat: Pick<MatchFormatConfig, 'pointCap' | 'scoringDirection'>,
  wiped: boolean,
): { points: BoutFlowPoint[]; doubles: number } {
  const reverse = matchFormat.scoringDirection === 'reverse_zero_loses';
  const points: BoutFlowPoint[] = [
    {
      number: 0,
      elapsedMs: 0,
      red: reverse ? matchFormat.pointCap : 0,
      blue: reverse ? matchFormat.pointCap : 0,
      kind: 'origin',
      side: null,
      card: null,
      isDouble: false,
    },
  ];
  const sum = { redEarned: 0, blueEarned: 0, ...NO_ADJUSTMENT };
  let doubles = 0;

  const lastDouble = ordered.map(({ isDouble }) => isDouble).lastIndexOf(true);
  const wipedFrom = lastDouble < 0 ? ordered.length - 1 : lastDouble;
  for (const [at, row] of ordered.entries()) {
    for (const part of SUMMED) sum[part] += row[part];
    if (row.isDouble) doubles += 1;
    // Direction first, penalties after — the order `recomputeMatchScore` uses.
    const off = wiped && at >= wipedFrom;
    const directed = off
      ? { redScore: 0, blueScore: 0 }
      : applyScoringDirection(matchFormat, sum.redEarned, sum.blueEarned);
    points.push({
      number: row.number,
      elapsedMs: row.elapsedMs,
      red: directed.redScore + sum.redPenalty + (off ? 0 : sum.redCorrected),
      blue: directed.blueScore + sum.bluePenalty + (off ? 0 : sum.blueCorrected),
      kind: row.kind,
      side: row.side,
      card: row.card,
      isDouble: row.isDouble,
    });
  }
  return { points, doubles };
}

/**
 * Why the round a chart draws ended. Its own closed snapshot (`rounds_json`) says it first: a series ends
 * with the reason of the last round somebody WON, or with "rounds spent", so a last round that met the
 * double cap kept its earned points on the chart, beside a board of 0–0. The bout's reason is for a round
 * with no reason of its own. Not `closedDuelsOf`: this file ships on every page, and that reader does not.
 */
export function roundEndReason(
  roundsJson: unknown,
  round: number,
  boutEndReason: string | null | undefined,
): string | null | undefined {
  const closed = Array.isArray(roundsJson)
    ? (roundsJson as (Partial<{ round: number; endReason: string | null }> | null)[])
    : [];
  return closed.find((one) => one?.round === round)?.endReason ?? boutEndReason;
}

export function buildBoutFlow({
  exchanges,
  penalties,
  corrections,
  redSideId,
  blueSideId,
  matchFormat,
  phaseType,
  endReason,
  roundsRun,
  currentRound = 1,
  clockEvents,
}: BuildBoutFlowArgs): BoutFlowSeries {
  const reverse = matchFormat.scoringDirection === 'reverse_zero_loses';
  const cap = matchFormat.pointCap;
  const doubleLoss = endReason === 'max_doubles';
  // Rounds (a best-of, any series of duels): only the drawn round, as the server
  // filters. A single round match keeps every row, `round_number` unread.
  //
  // The filter comes AFTER the numbers: the list numbers the whole bout, and a line that
  // numbered its round from 1 lit another round's hit in it (ruling 1967).
  const ordered = ascendingWithNumbers([
    ...exchangeDrafts(exchanges),
    ...penaltyDrafts(penalties, redSideId, blueSideId),
    ...correctionDrafts(corrections, redSideId, blueSideId),
  ]).filter(({ round }) => !roundsRun || round === currentRound);
  const wiped = doubleLoss || endReason === 'max_doubles_draw';
  const { points, doubles } = accumulate(ordered, matchFormat, wiped);

  const maxDoubles = getEffectiveMaxDoubles({ phaseType: phaseType ?? undefined }, matchFormat);
  return {
    points,
    xAxis: resolveAxis(points),
    pauses: clockEvents ? foldPauses(clockEvents) : [],
    ...summarise(points),
    doubles,
    maxDoubles: maxDoubles === null || maxDoubles <= 0 ? null : maxDoubles,
    doubleLoss,
    pointCap: capHidden(matchFormat) ? null : cap,
    reverse,
  };
}

/**
 * No cap line under venues, nor under survivor (ruling 1231): a team out ends the bout, not the
 * cap. A rule the format refuses is no rule (`survivorInForce`), and its cap line stays. Both sides
 * are read as teams: the TV's payload carries no team flag, and the public match page and the pad's
 * result screen, which could tell, do not pass theirs. So an individual bout under a club's
 * survivor rule draws no cap line either, on all three: display only.
 */
const capHidden = (format: MatchFormatConfig): boolean =>
  format.scoringUnit === 'venues' || survivorInForce(format, { bothTeams: true });
