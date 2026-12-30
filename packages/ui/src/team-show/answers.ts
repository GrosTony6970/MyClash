/**
 * The TV's swap answers (slice 4, call 24; ruling 1251). The TV keeps no memory: what is answered
 * is rebuilt from the clock rows it reads, so a TV reloaded mid-bout says the same. Pure.
 *
 * For each side, the swap answered is the highest swap `swapDue` gives, with no answers, on the
 * counters as they stood at each start or resume of the open round: the highest, not the latest,
 * so a swap answered before a clock reset stays answered after it, as on the pad. A resume of
 * another period (an earlier round, a step of extra time for a time rule) answers nothing in this
 * one: its counters carry that period, so its answer is held under another key.
 *
 * "As they stood" at a resume R: its time is R's clock position; its rows are those placed before
 * R. A row of an earlier segment is before R, one of a later segment after it. In R's segment a row
 * is before R when its clock position is nearer R's than the next halt's; with no halt after R yet
 * (the clock still runs) every row with a position is (ruling 1227: nothing new is entered while it
 * runs). A row with no position is placed by the server's time against R's. An edited hit is placed
 * at its root and counts at R with the version that stood then (`versionAt`): an edit after R moves
 * "now", never what R saw. The pad's "Swap done" and "Not now" are never read: the TV cannot see
 * them.
 *
 * Named, display only:
 * - A void after R. An Exchange keeps no time of its void (`voided` only, 0001), so R is recounted
 *   without the voided hit: a swap the TV had answered can read "Swap now" again until the next
 *   resume, where the pad keeps its answer (its max-merge). A void on the pad never brings an
 *   answered swap back; on the TV it can, for one halt.
 * - A colour swap mid-bout under "one team at a time": past resumes are recounted with today's
 *   colours (red odd, blue even), where the pad keeps its answers by team. The two can differ at
 *   the next swap.
 *
 * The open round starts at the clock's round mark (`ClockEvent.opensRound`). An API that sends the
 * bout's teams always sends that mark (both slice 4b); an older one sends no teams, so the TV asks
 * no answer of it (`tvCorners` needs both teams).
 */
import type { MatchFormatConfig } from '@myclash/types';
import type { OnPisteRow } from '@myclash/types/lineups';
import {
  canSwap,
  ruleInForce,
  swapClockOf,
  swapDue,
  swapPoints,
  type SwapAnswers,
  type SwapCorner,
  type SwapCounters,
} from '@myclash/types/team-swap';
import type { ClockEvent, ExchangeRow, MatchScoreCorrection, Penalty } from '../types/match-events';
import { buildBoutFlow } from '../utils/bout-flow';
import {
  bothTeams,
  inOpenRound,
  roundOf,
  roundsRunOf,
  teamIdOf,
  type TvBout,
  type TvRows,
} from './bout';
import {
  nearerFirst,
  openRoundStart,
  placeCard,
  placeExchanges,
  positionAfter,
  segmentOfEvent,
  versionAt,
  type PlacedRow,
} from './places';
import { lineupRowsOf, survivorCuesOnTv } from './survivor';

/**
 * The sides a swap can be due for, as on the pad: both teams, a rule in force, someone to swap to.
 * Under survivor, not a side whose roster, or the bout's line-ups, the server could not read
 * (`'unknown'`): survivor counts a side on its names and on who is on, and a lost read is never "no
 * names" or "nobody on" (2b). The pad counts on what it holds; the TV holds nothing, so that side
 * shows no count and answers nothing until a read comes back, as its leg and "next" do.
 */
export function tvCorners(bout: TvBout): SwapCorner[] {
  const format = bout.matchFormat;
  const rule = format && bothTeams(bout) ? ruleInForce(format) : null;
  if (rule === null) return [];
  const lost = (team: TvBout['redTeam']) =>
    rule.who === 'own' && (team === 'unknown' || !Array.isArray(bout.lineups));
  return (['red', 'blue'] as const).flatMap((color) => {
    const team = color === 'red' ? bout.redTeam : bout.blueTeam;
    const teamId = teamIdOf(bout, color);
    return teamId && canSwap(team ?? 'unknown') && !lost(team) ? [{ color, teamId }] : [];
  });
}

/** The counters now, at `elapsedMs` of the open round: every row of it, every line-up row. */
export function tvCounters(bout: TvBout, rows: TvRows, elapsedMs: number): SwapCounters | null {
  const format = bout.matchFormat;
  if (!format) return null;
  const start = openRoundStart(rows.events);
  return countersOf(bout, format, {
    exchanges: inOpenRound(bout, rows.exchanges),
    cards: inOpenRound(bout, rows.cards),
    corrections: inOpenRound(bout, rows.corrections),
    lineups: lineupRowsOf(bout),
    elapsedMs,
    levelSteps: levelStepsIn(rows.events, start, rows.events.length),
  });
}

/** The highest swap answered at a start or a resume of the open round, by answer key. */
export function tvAnswers(bout: TvBout, corners: readonly SwapCorner[], rows: TvRows): SwapAnswers {
  const format = bout.matchFormat;
  const answers: Record<string, number> = {};
  if (!format || corners.length === 0) return answers;
  const { events } = rows;
  const start = openRoundStart(events);
  const exchanges = inOpenRound(bout, rows.exchanges);
  const cards = inOpenRound(bout, rows.cards);
  const corrections = inOpenRound(bout, rows.corrections);
  const exchangePlaces = placeExchanges(events, rows.exchanges);
  events.forEach((event, index) => {
    if (index <= start || (event.type !== 'start' && event.type !== 'resume')) return;
    const before = beforeResume(events, index);
    const counters = countersOf(bout, format, {
      exchanges: exchanges.flatMap((row) => {
        const placed = exchangePlaces.get(row)!;
        return before(placed) ? [versionAt(placed.versions, event.occurredAt)] : [];
      }),
      cards: cards.filter((card) => before(placeCard(events, card))),
      corrections: corrections.filter((row) => before(placeCard(events, row))),
      lineups: lineupRowsOf(bout).filter((row) => !later(row.occurredAt, event.occurredAt)),
      elapsedMs: positionAfter(events, index),
      levelSteps: levelStepsIn(events, start, index),
    });
    for (const corner of corners) {
      const due = swapDue(format, corner, counters, {});
      if (due) answers[due.key] = Math.max(answers[due.key] ?? 0, due.k);
    }
  });
  return answers;
}

const later = (a: string, b: string) => Date.parse(a) > Date.parse(b);

/** Is a placed row before the resume at `index` (the rule in this file's header)? */
function beforeResume(events: readonly ClockEvent[], index: number) {
  const segment = segmentOfEvent(events, index);
  const positionMs = positionAfter(events, index);
  const stop = events.findIndex((e, i) => i > index && (e.type === 'halt' || e.type === 'end'));
  const nextStopMs = stop === -1 ? null : positionAfter(events, stop);
  const at = events[index]!.occurredAt;
  return ({ place, recordedAt }: PlacedRow): boolean => {
    if (place.segment !== null && place.segment !== segment) return place.segment < segment;
    if (place.positionMs === null) return recordedAt !== null && later(at, recordedAt);
    return nextStopMs === null || nearerFirst(place.positionMs, positionMs, nextStopMs);
  };
}

/** The steps of extra time the open round took between `start` and `end` (exclusive). */
const levelStepsIn = (events: readonly ClockEvent[], start: number, end: number): number =>
  events.slice(start + 1, end).filter((event) => event.type === 'level_resolution').length;

interface CountedRows {
  exchanges: ExchangeRow[];
  cards: Penalty[];
  corrections: MatchScoreCorrection[];
  lineups: OnPisteRow[];
  elapsedMs: number;
  levelSteps: number;
}

/**
 * The counters on `rows`: ONE builder for "now" and for each resume, so a decision never reads two
 * sources. The points are the open round's board built from the hits' stored points, its cards and
 * its score corrections, in the scorer's order (earn → direction → the rest), as the bout chart draws it (`buildBoutFlow`):
 * never `red_score` for one and this sum for the other (review pass 1, MINOR 9).
 */
function countersOf(bout: TvBout, format: MatchFormatConfig, rows: CountedRows): SwapCounters {
  const flow = buildBoutFlow({
    exchanges: rows.exchanges,
    penalties: rows.cards,
    corrections: rows.corrections,
    redSideId: bout.redSideId,
    blueSideId: bout.blueSideId,
    matchFormat: format,
    phaseType: bout.phaseType,
    roundsRun: roundsRunOf(bout),
    currentRound: roundOf(bout),
  });
  const last = flow.points[flow.points.length - 1]!;
  const clock = swapClockOf({
    matchFormat: format,
    phaseType: bout.phaseType,
    matchNumberLabel: bout.matchNumberLabel,
    round: roundOf(bout),
    levelSteps: rows.levelSteps,
  });
  return {
    exchanges: rows.exchanges.length,
    points: swapPoints({ redScore: last.red, blueScore: last.blue }, format),
    ...clock,
    elapsedMs: rows.elapsedMs,
    survivor: survivorCuesOnTv(bout, rows.exchanges, rows.lineups),
  };
}
