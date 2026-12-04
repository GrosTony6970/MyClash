/**
 * Where a row sits on the bout's clock, for the TV's team lines (slice 4, calls 17, 24 and 30). Pure.
 *
 * The clock is cut into SEGMENTS by every row that moves it other than by running: a reset (the
 * referee's, a new round's zero, the bout's), a step of extra time and a correction of the time.
 * A row is placed in the segment the server recorded it in (`recorded_at`, the server's clock,
 * against the moving row's own time, placed on the server's clock too), then by its clock position
 * inside it. Positions of two segments are never compared: the clock went back between them.
 *
 * Named (display only): a hit queued offline is recorded when it arrives, so a hit of one segment
 * sent after a reset, a step of extra time or a correction is read in the next one (a step can be
 * pressed late, `level-step.ts`, and the plan's reset case widens to these two). A correction made
 * while the clock runs (`adjustTime` has no status check) cuts a segment in mid-run: the halt
 * after it is then of the next segment, and a large backward correction can read a row of the run
 * before it as after.
 */
import { foldClockEvent, type Fold } from '../utils/bout-flow-clock';
import type { ClockEvent, ExchangeRow, Penalty } from '../types/match-events';

/** Where a row or a line-up change sits: its segment, its position in it (null: not known). */
export interface Place {
  /** Null when the server's time of the row is not known: read as the segment it is compared to. */
  segment: number | null;
  positionMs: number | null;
}

/** The rows that cut the clock into segments. */
const MOVES_THE_CLOCK = new Set(['reset_clock', 'reset_match', 'level_resolution', 'adjust_time']);

const freshFold = (): Fold => ({ activeMs: 0, runningFrom: null, open: null, pauses: [] });

/**
 * Is a row at `positionMs` nearer the stop at `firstMs` than the one at `secondMs`? Hits and cards
 * are entered while halted (ruling 1227), so a row belongs to the nearer of the two stops around
 * it: the tablet's fold and the server's can place one halt a little apart (2b call 5), and this
 * holds while the run between them is longer than twice that gap. A tie goes to the second. The
 * answers' resumes and the leg's start both ask here.
 */
export const nearerFirst = (positionMs: number, firstMs: number, secondMs: number): boolean =>
  Math.abs(positionMs - firstMs) < Math.abs(positionMs - secondMs);

/**
 * The clock position at a server time `at`: the bout chart's own fold of the clock rows up to it
 * (`foldClockEvent`: corrections and steps of extra time honoured), plus the run still going then.
 */
export function positionAt(events: readonly ClockEvent[], at: string): number {
  const time = Date.parse(at);
  const fold = freshFold();
  for (const event of events) {
    if (Date.parse(event.occurredAt) > time) break;
    foldClockEvent(fold, event);
  }
  const running = fold.runningFrom === null ? 0 : time - Date.parse(fold.runningFrom);
  return Math.max(0, fold.activeMs + Math.max(0, running));
}

/** The clock position just after the row at `index` (a resume: where the clock runs on from). */
export function positionAfter(events: readonly ClockEvent[], index: number): number {
  const fold = freshFold();
  for (const event of events.slice(0, index + 1)) foldClockEvent(fold, event);
  return fold.activeMs;
}

/** The segment of the clock row at `index`: the rows before it that moved the clock. */
export const segmentOfEvent = (events: readonly ClockEvent[], index: number): number =>
  events.slice(0, index).filter((event) => MOVES_THE_CLOCK.has(event.type)).length;

/** Where `segment` starts on the clock: 0 for the first, else just after the row that opened it. */
export function segmentHead(events: readonly ClockEvent[], segment: number): number {
  let seen = 0;
  for (const [index, event] of events.entries()) {
    if (!MOVES_THE_CLOCK.has(event.type)) continue;
    seen += 1;
    if (seen === segment) return positionAfter(events, index);
  }
  return 0;
}

/** The segment a server time falls in: the rows that moved the clock before it. */
export function segmentAt(events: readonly ClockEvent[], at: string): number {
  const time = Date.parse(at);
  return events.filter((e) => MOVES_THE_CLOCK.has(e.type) && Date.parse(e.occurredAt) < time)
    .length;
}

/**
 * Where the open round starts in `events`: after the last row that zeroes a round, a new round's
 * reset (`opensRound`) or the bout's; -1 when none. Asked only of a bout whose teams the API sent,
 * and an API that sends the teams always marks a round's reset (both slice 4b).
 */
export function openRoundStart(events: readonly ClockEvent[]): number {
  let start = -1;
  events.forEach((event, index) => {
    if (event.type === 'reset_match' || (event.type === 'reset_clock' && event.opensRound)) {
      start = index;
    }
  });
  return start;
}

/**
 * A row as the TV places it. An edited hit is placed where its first version stood (call 17): an
 * edit writes a new row with no clock time, so its root (`corrected_exchange_id`, followed to the
 * end; the voided rows are on the wire) gives the position and the server's time.
 */
export interface PlacedRow {
  place: Place;
  /** The server's time of the row; null when not known. */
  recordedAt: string | null;
}

/** An Exchange placed at its root, with its versions: the root first, the row itself last. */
export interface PlacedExchange extends PlacedRow {
  versions: readonly ExchangeRow[];
}

/** Each exchange's place, from its root, and its chain of versions. */
export function placeExchanges(
  events: readonly ClockEvent[],
  all: readonly ExchangeRow[],
): Map<ExchangeRow, PlacedExchange> {
  const byId = new Map(all.map((row) => [row.id, row]));
  const versionsOf = (row: ExchangeRow): ExchangeRow[] => {
    const versions = [row];
    for (let hops = 0; versions[0]!.corrected_exchange_id && hops < all.length; hops += 1) {
      const before = byId.get(versions[0]!.corrected_exchange_id!);
      if (!before) break;
      versions.unshift(before);
    }
    return versions;
  };
  return new Map(
    all.map((row) => {
      const versions = versionsOf(row);
      const root = versions[0]!;
      const at = placed(events, root.recorded_at ?? null, root.clockTimeMs ?? null);
      return [row, { ...at, versions }];
    }),
  );
}

/**
 * The version of an edited hit that stood at the server time `at`: the latest recorded before it
 * (an edit's own `recorded_at` is when the value changed); the root when none was, as the row is
 * placed at its root (a root placed before `at` by its position can arrive after it: a hit queued
 * offline). Read as live: an edit voids the version it replaces, which stood until then.
 */
export function versionAt(versions: readonly ExchangeRow[], at: string): ExchangeRow {
  const time = Date.parse(at);
  const stood = versions.filter((v) => v.recorded_at && Date.parse(v.recorded_at) < time);
  const version = stood[stood.length - 1] ?? versions[0]!;
  return version.voided ? { ...version, voided: false } : version;
}

/** A card's place: its own (a card is never edited, only voided). */
export const placeCard = (events: readonly ClockEvent[], card: Penalty): PlacedRow =>
  placed(events, card.recorded_at ?? null, card.clock_time_ms ?? null);

function placed(
  events: readonly ClockEvent[],
  recordedAt: string | null,
  positionMs: number | null,
): PlacedRow {
  const segment = recordedAt === null ? null : segmentAt(events, recordedAt);
  return { place: { segment, positionMs }, recordedAt };
}
