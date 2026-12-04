/**
 * The leg (slice 4, call 30): the points each side took since the last change of either side, as
 * the TV shows it ("Anna 3 – 1 Xavier"). Display only. Pure.
 *
 * 1. The open round's live hits, each placed where its first version stood (call 17).
 * 2. The start: the later of the two sides' `since` (the line-up row that put each Fighter on), on
 *    the server's clock like the clock rows, so the two compare. A hit's own time is the tablet's
 *    and is never compared with it.
 * 3. A hit is in the leg when its stamp pair is the pair on the piste now, and it sits at or after
 *    the start: a later segment, or in the start's segment nearer the start than the stop before
 *    it (the segment's head when no halt came before; a hit of unknown position is in), the
 *    answers' own rule for two folds.
 *    A step of extra time or a correction of the time is no change of Fighter: the leg runs on.
 * 4. Cards are out (ruling 1249).
 * 5. A `since` older than the latest reset of the clock starts the leg at that reset: the hits
 *    before it are out, whatever their position.
 */
import { onPisteRow, type OnPisteRow } from '@myclash/types/lineups';
import type { ClockEvent, ExchangeRow } from '../types/match-events';
import { inOpenRound, teamIdOf, type TvBout, type TvColor, type TvRows } from './bout';
import {
  nearerFirst,
  placeExchanges,
  positionAfter,
  positionAt,
  segmentAt,
  segmentHead,
  segmentOfEvent,
  type Place,
} from './places';
import { lineupRowsOf } from './survivor';

/** The points each side took in the leg. */
export interface Leg {
  red: number;
  blue: number;
}

/**
 * The leg now; null unless the line-ups were read and both sides have someone on (call 10: a side
 * with nobody recorded has no leg).
 */
export function legOf(bout: TvBout, rows: TvRows): Leg | null {
  if (!Array.isArray(bout.lineups)) return null;
  const on = (color: TvColor) => {
    const teamId = teamIdOf(bout, color);
    return teamId === null ? null : onPisteRow(lineupRowsOf(bout), teamId);
  };
  const red = on('red');
  const blue = on('blue');
  if (red === null || blue === null) return null;
  const start = legStart(rows.events, laterOf(red.occurredAt, blue.occurredAt));
  const places = placeExchanges(rows.events, rows.exchanges);
  const leg: Leg = { red: 0, blue: 0 };
  for (const row of inOpenRound(bout, rows.exchanges)) {
    if (!sameStamps(row, red, blue) || !atOrAfter(places.get(row)!.place, start)) continue;
    leg.red += row.red_score_delta ?? 0;
    leg.blue += row.blue_score_delta ?? 0;
  }
  return leg;
}

const laterOf = (a: string, b: string): string => (Date.parse(a) >= Date.parse(b) ? a : b);

/** The pair on the hit is the pair on the piste: each side's member row and number. */
const sameStamps = (row: ExchangeRow, red: OnPisteRow, blue: OnPisteRow): boolean =>
  (row.red_team_slot_id ?? null) === red.teamSlotId &&
  (row.red_position ?? null) === red.position &&
  (row.blue_team_slot_id ?? null) === blue.teamSlotId &&
  (row.blue_position ?? null) === blue.position;

/**
 * Where the leg starts: a known segment and position, and the stop before it in that segment (its
 * head when no halt came before: a hit entered at the halt that opened the segment, before the
 * change, is out).
 */
type Start = { segment: number; positionMs: number; stopBeforeMs: number };

/** Where the leg starts: `since`, or the latest reset of the clock after it (rule 5). */
function legStart(events: readonly ClockEvent[], since: string): Start {
  let reset = -1;
  events.forEach((event, index) => {
    if (event.type === 'reset_clock' && Date.parse(event.occurredAt) > Date.parse(since)) {
      reset = index;
    }
  });
  // A reset puts the clock to zero: the leg starts at the head of the segment it opens.
  if (reset !== -1) {
    return { segment: segmentOfEvent(events, reset) + 1, positionMs: 0, stopBeforeMs: 0 };
  }
  const segment = segmentAt(events, since);
  const positionMs = positionAt(events, since);
  // The halts and ends of the segment before the start's own halt (positions only grow inside one).
  const stops = events.flatMap((event, index) => {
    const stop = event.type === 'halt' || event.type === 'end';
    if (!stop || later(event.occurredAt, since) || segmentOfEvent(events, index) !== segment) {
      return [];
    }
    const at = positionAfter(events, index);
    return at < positionMs ? [at] : [];
  });
  return { segment, positionMs, stopBeforeMs: Math.max(segmentHead(events, segment), ...stops) };
}

const later = (a: string, b: string) => Date.parse(a) > Date.parse(b);

/**
 * A hit's place at or after the start; a hit with no server time is read in the start's segment.
 * In that segment a hit is in when it is nearer the start than the stop before it (`nearerFirst`,
 * the answers' rule): a hit entered at the halt of the change, placed a little before it by the
 * tablet's fold, is in the new leg.
 */
function atOrAfter(place: Place, start: Start): boolean {
  if (place.segment !== null && place.segment !== start.segment) {
    return place.segment > start.segment;
  }
  if (place.positionMs === null) return true;
  return !nearerFirst(place.positionMs, start.stopBeforeMs, start.positionMs);
}
