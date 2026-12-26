import { hhmmToMinutes, utcToZonedParts } from '@myclash/time';
import type { BarName } from '@myclash/types';
import { shiftBlocksFrom, type CascadeBlock } from './block-cascade';

/**
 * Decide what dragging a programme bar is allowed to do, before anything is
 * written.
 *
 * Three faults lived inside `moveBlock`'s write loop, all of them at a
 * boundary:
 *
 * 1. **A finished bout had its plan rewritten.** The loop moved every bout
 *    behind the bar, whatever state it was in, so a bout already fought — or
 *    being fought right then — got a new planned time. That is history being
 *    edited. The board shows a finished bout where it actually ran, so the plan
 *    and the record stopped agreeing and nothing said which was true. Only a
 *    bout still waiting to be fought moves now, which is the same allowlist the
 *    per-piste "+N" control uses (`shiftLiceRemaining`); both running-late
 *    controls state one rule.
 *
 * 2. **A shift across midnight was half applied.** The bars clamp — `minToTime`
 *    at 23:59 and `shiftBlocksFrom` at 00:00 — while the bouts are plain
 *    millisecond arithmetic and roll onto the next day. So a big enough drag
 *    left the bars stacked on the edge of the day and the bouts beyond it,
 *    permanently disagreeing, with nothing on the board to say so. Half a shift
 *    is worse than none, so a shift that cannot be applied whole is refused
 *    whole.
 *
 * 3. **The decision was tangled into the write loop**, so none of it could be
 *    tested without a database. It lives here instead; the service reads either
 *    side of it and writes what comes out.
 *
 * Pure: no I/O and no clock. Times in, times out.
 */

/** Minute-of-day of 00:00 — below it a shift has fallen off the previous day. */
const DAY_FIRST_MIN = 0;

/**
 * Minute-of-day of 23:59.
 *
 * Not an arbitrary edge: it is exactly what `clampedMinToTime` clamps to, so a
 * bar asked to land past it is written wrong rather than refused. The refusal
 * below is what stops that write happening at all.
 *
 * Exported so the clamp and the refusal are the SAME number. They were written
 * as two copies of `23 * 60 + 59` with a comment claiming they agreed, which is
 * the kind of claim that stops being true without anything failing.
 */
export const DAY_LAST_MIN = 23 * 60 + 59;

/**
 * `HH:MM` for a minute-of-day, CLAMPED into the day.
 *
 * The clamp is not a style choice and cannot simply be removed:
 * `event_programme_blocks.start_time` and `end_time` are Postgres `TIME`
 * columns (migration 0028), which will not accept 24:30. A bar asked to land
 * past the end of the day has to become something, and 23:59 is what it
 * becomes.
 *
 * The name says so because a clamp is a silent lie by default. Four functions
 * call this, and they are NOT equally safe:
 *
 *   - `layProgramme` — safe to clamp. It returns a PROPOSAL and writes
 *     nothing; an over-long day shows its last bar pinned to 23:59, which is a
 *     fair way to say "this does not fit".
 *   - `moveBlock` and `applyDayShift` — cannot reach the clamp. `planTimeShift`
 *     refuses any shift that would carry a bar past `DAY_LAST_MIN` before
 *     either of them writes, which is exactly the property that refusal buys
 *     (see block-move-plan.ts, fault 2).
 *   - `generate` — CAN reach it, and this is the one that hurts. A clamped bar
 *     is written while the bouts inside it are placed by millisecond arithmetic
 *     and roll onto the next calendar day, so the bar and its fights disagree
 *     permanently. `generate` may not refuse the way a bar move does — it warns
 *     and continues on purpose, so one over-long block does not throw away a
 *     whole generated programme — so it warns about this instead. Silence was
 *     the actual defect; the clamp is the mechanism.
 */
export function clampedMinToTime(min: number): string {
  const clamped = Math.max(0, Math.min(min, DAY_LAST_MIN));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** The one bout state a bar move may retime. See fault 1 above. */
const MOVABLE_STATUS = 'scheduled';

/** What the refusal calls a bar: in English for its sentence, and what names it in any language. */
export interface NamedBar {
  label: string;
  name: BarName;
}

/** A same-day programme bar, with the name the refusal will call it by. */
export interface MoveDayBlock extends CascadeBlock, NamedBar {}

/** A bout the move might retime, as the service reads it. */
export interface MoveCandidateMatch {
  id: string;
  scheduledAt: string | null;
  status: string;
  /** What the operator calls the bout. Never its id — the refusal is read by a human. */
  label: string | null;
}

/** One bout to retime, ready for the batch write. */
export interface PlannedMatchShift {
  id: string;
  scheduledAt: string;
}

export interface BlockMovePlan {
  /** Empty when the move is refused — a refused move writes nothing at all. */
  matchShifts: PlannedMatchShift[];
  blockShifts: CascadeBlock[];
  /**
   * An English sentence when the move must be refused whole, else null: the
   * problem's `detail`, which every reader without a translation shows.
   */
  refusal: string | null;
  /**
   * The same refusal as facts, sent under the code `schedule_past_midnight` so
   * the schedule says it in the organiser's language (the coded-refusal
   * exception of `failure-message.ts`, chosen by the operator 2026-11-21).
   */
  refusalFacts: MidnightRefusal | null;
}

/** Whose shift it is: one bar dragged by hand, or the whole rest of the day pushed back. */
export type ShiftAction = { kind: 'move'; bar: NamedBar } | { kind: 'delay' };

/** What the shift would carry past midnight: a bar, or a fight by its code. */
export type CrossingThing = { kind: 'bar'; bar: NamedBar } | { kind: 'fight'; name: string | null };

/** A midnight refusal's facts: who shifts, by how much, what crosses, from when to when. A bar goes as
 *  what names it: a bar Suggest made has no typed name, and its English one is no use in French. */
export interface MidnightRefusal {
  action: { kind: 'move'; bar: BarName } | { kind: 'delay' };
  deltaMin: number;
  crossing: { kind: 'bar'; name: BarName } | { kind: 'fight'; name: string | null };
  from: string;
  to: string;
}

/**
 * A bout's day (`YYYY-MM-DD`), clock (`HH:MM`) and minute of the day, on the
 * EVENT's clock: the clock its bar's "HH:MM" is on. Not the UTC prefix of the
 * ISO string and not the server's clock, either of which files a late bout
 * under the wrong day wherever the Event's zone is not the server's. `ms` is
 * an instant already read (one parser per bout, as before: `Date.parse`).
 */
function onEventClock(ms: number, zone: string): { day: string; hhmm: string; min: number } {
  // A finite instant in a zone `eventZone` vouched for always reads.
  const parts = utcToZonedParts(new Date(ms).toISOString(), zone)!;
  return { ...parts, min: hhmmToMinutes(parts.hhmm) };
}

/**
 * `HH:MM` for a minute-of-day that may sit outside the day.
 *
 * Deliberately NOT `minToTime`: that clamps, and a refusal has to name the time
 * the shift would really have produced. Saying "23:59" about a bar that was
 * heading for 01:00 describes the bug instead of the cause.
 */
function clockOfMin(min: number): string {
  const wrapped = ((min % 1440) + 1440) % 1440;
  return `${String(Math.floor(wrapped / 60)).padStart(2, '0')}:${String(wrapped % 60).padStart(2, '0')}`;
}

/** Something the shift would have pushed off the end (or the front) of the day. */
interface Crossing {
  thing: CrossingThing;
  from: string;
  to: string;
}

function refusedPlan(action: ShiftAction, deltaMin: number, crossing: Crossing): BlockMovePlan {
  const signed = deltaMin > 0 ? `+${deltaMin}` : String(deltaMin);
  const opening = action.kind === 'move' ? `Moving "${action.bar.label}"` : 'Pushing the day back';
  const { thing } = crossing;
  const what =
    thing.kind === 'bar'
      ? `the bar "${thing.bar.label}"`
      : thing.name
        ? `the fight ${thing.name}`
        : 'a fight';
  return {
    matchShifts: [],
    blockShifts: [],
    refusal:
      `${opening} by ${signed} min would carry ${what} past midnight ` +
      `(${crossing.from} becomes ${crossing.to}). Nothing was moved.`,
    refusalFacts: {
      action: action.kind === 'move' ? { kind: 'move', bar: action.bar.name } : action,
      deltaMin,
      crossing: thing.kind === 'bar' ? { kind: 'bar', name: thing.bar.name } : thing,
      from: crossing.from,
      to: crossing.to,
    },
  };
}

/**
 * The first bar the shift would push outside the day, in clock order.
 *
 * Clock order, not row order: the database does not promise one, and an
 * operator who moves the same bar twice must be told about the same offender
 * both times.
 */
function firstBarPastMidnight(input: {
  deltaMin: number;
  fromMin: number;
  dayBlocks: MoveDayBlock[];
}): Crossing | null {
  if (input.deltaMin === 0) return null;

  for (const bar of [...input.dayBlocks].sort((a, b) => a.startMin - b.startMin)) {
    if (bar.startMin < input.fromMin) continue; // earlier bars stay put
    const rawStart = bar.startMin + input.deltaMin;
    const rawEnd = rawStart + (bar.endMin - bar.startMin);
    const thing: CrossingThing = { kind: 'bar', bar };
    if (rawStart < DAY_FIRST_MIN) {
      return { thing, from: clockOfMin(bar.startMin), to: clockOfMin(rawStart) };
    }
    if (rawEnd > DAY_LAST_MIN) {
      return { thing, from: clockOfMin(bar.endMin), to: clockOfMin(rawEnd) };
    }
  }
  return null;
}

/**
 * The bouts the shift retimes, or the first one it would push onto another day.
 *
 * The status filter runs BEFORE the crossing check on purpose. A bout that is
 * not moving cannot be carried anywhere, and testing it first would let one
 * finished bout near midnight ground every late-running day.
 */
function planMatchShifts(input: {
  deltaMin: number;
  fromMin: number;
  blockDateIso: string;
  zone: string;
  matches: MoveCandidateMatch[];
}): { shifts: PlannedMatchShift[]; crossing: Crossing | null } {
  const candidates = input.matches
    .filter((m): m is MoveCandidateMatch & { scheduledAt: string } => Boolean(m.scheduledAt))
    .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));

  const shifts: PlannedMatchShift[] = [];
  for (const match of candidates) {
    // History, not plan. A bout that has started, finished or been voided keeps
    // the time it was given — see fault 1.
    if (match.status !== MOVABLE_STATUS) continue;
    const atMs = Date.parse(match.scheduledAt);
    if (Number.isNaN(atMs)) continue; // an unreadable time is not on any day
    const at = onEventClock(atMs, input.zone);
    // Same Event day as the bar, and at or after the cut, on the Event's clock.
    if (at.day !== input.blockDateIso || at.min < input.fromMin) continue;

    const shiftedMs = atMs + input.deltaMin * 60_000;
    const shiftedIso = new Date(shiftedMs).toISOString();
    const shifted = onEventClock(shiftedMs, input.zone);
    if (shifted.day !== input.blockDateIso) {
      return {
        shifts: [],
        crossing: {
          thing: { kind: 'fight', name: match.label },
          from: at.hhmm,
          to: shifted.hhmm,
        },
      };
    }
    shifts.push({ id: match.id, scheduledAt: shiftedIso });
  }
  return { shifts, crossing: null };
}

/**
 * Work out which bars and which bouts a shift retimes, or why it cannot happen.
 *
 * The cut is a minute of the day: everything at or after it follows. Both
 * running-late paths come through here — dragging one bar, and pushing the
 * whole day back — so the three rules above are one implementation rather than
 * two that will drift.
 *
 * Bars are checked before bouts so the sentence an operator gets names the
 * structure of the day before it names one fight in it.
 */
export function planTimeShift(input: {
  /** Whose shift: one bar moved by hand, or the day pushed back. */
  action: ShiftAction;
  deltaMin: number;
  /** Everything at or after this minute of the day follows the shift. */
  fromMin: number;
  /** The wall-clock day being shifted, as `YYYY-MM-DD`. */
  blockDateIso: string;
  /** The Event's zone: the clock the bars' "HH:MM" and this day are on. */
  zone: string;
  dayBlocks: MoveDayBlock[];
  matches: MoveCandidateMatch[];
}): BlockMovePlan {
  const barCrossing = firstBarPastMidnight(input);
  if (barCrossing) return refusedPlan(input.action, input.deltaMin, barCrossing);

  const { shifts, crossing } = planMatchShifts(input);
  if (crossing) return refusedPlan(input.action, input.deltaMin, crossing);

  return {
    matchShifts: shifts,
    // Past the refusals above, no bar can reach either clamp, so this returns
    // the raw shift every time. That is the property they buy.
    blockShifts: shiftBlocksFrom(input.dayBlocks, input.fromMin, input.deltaMin),
    refusal: null,
    refusalFacts: null,
  };
}

/** Dragging one programme bar to a new start time. */
export function planBlockMove(input: {
  movedBlockId: string;
  movedBar: NamedBar;
  deltaMin: number;
  /** The moved bar's start before the drag. */
  oldStartMin: number;
  blockDateIso: string;
  zone: string;
  dayBlocks: MoveDayBlock[];
  matches: MoveCandidateMatch[];
}): BlockMovePlan {
  // A drag whose bar is not among the day's rows cascades no bars. Hiding them
  // from the plan keeps it from refusing a cascade that is not going to happen.
  const movedIsOnTheDay = input.dayBlocks.some((b) => b.id === input.movedBlockId);
  return planTimeShift({
    action: { kind: 'move', bar: input.movedBar },
    deltaMin: input.deltaMin,
    fromMin: input.oldStartMin,
    blockDateIso: input.blockDateIso,
    zone: input.zone,
    dayBlocks: movedIsOnTheDay ? input.dayBlocks : [],
    matches: input.matches,
  });
}

/**
 * Pushing the rest of a day back (or pulling it forward) by a measured delay.
 *
 * No bar is dragged here, so the cut is the clock: the operator says "we are
 * twenty minutes late from now on". Bars have no status to filter on, which is
 * why the cut exists at all — for the bouts, `MOVABLE_STATUS` has already said
 * everything that has begun stays put.
 */
export function planDayDelay(input: {
  deltaMin: number;
  fromMin: number;
  blockDateIso: string;
  zone: string;
  dayBlocks: MoveDayBlock[];
  matches: MoveCandidateMatch[];
}): BlockMovePlan {
  return planTimeShift({ action: { kind: 'delay' }, ...input });
}
