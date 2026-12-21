/**
 * duty-move-notice.ts — the "your duty moved" message of a referee (operator ruling 1073).
 *
 * Paul has refereed five bouts of Pool 3, and at 11:00 the organiser moves the last five from 11:30 to
 * 15:00. Zoé's Pool has not started, and moves from 14:00 to 16:00. Both are told, ONCE, ten minutes after
 * the last move, as the people of a moved Workshop are (`workshop-move-notice.ts`), and only when the bouts
 * they wait for moved by 15 minutes or more (`dutyMoved`, the rule of the reminder too). A ring a few
 * minutes late, a bout that ended, a change of piste and a move that was undone tell nobody.
 *
 * The queue holds one message per duty and referee (`dutyAlertKey`), with where each bout was before the
 * FIRST move (`from`) and where the last retime left it (`to`). The retimes hand the bouts as they are NOW,
 * never as they were, so "before" comes from the queue (`moveOf`): the message that waits; else the
 * newest of the last message and the duty's own "starting soon" alert, which the lock set. Nothing held: nobody
 * knows where the bouts were, and nothing is told; the reminder still follows the new time. So the first time a
 * Pool is ever given is no move. A time given back after "its new time is not set yet" is one: that
 * message is held for a day, and it is the memory.
 *
 * It is worked out again as it fires (`dutyAsItStands`), and what it found stays with the job: a refresh that
 * read the bouts too early, or two at once, cannot send an old time, nor tell one move twice.
 *
 * The lock (controller ruling K3). A plan unlocked when the message fires sends none, and a move made while
 * unlocked queues none: the next lock asks it of each duty it tells, by the same rule, from what the referee was
 * told (`scheduleRefereeAssignmentMoved`). The lock message names no time: a duty whose rows changed gets it
 * too, beside this one when its start moved by 15 minutes or more (controller ruling K3b).
 *
 * Named, not closed. A referee whose alert is no longer held (the main switch was off, the duty was locked
 * after its start, an alert older than a day) is not told either. A refresh at the instant the message is
 * being sent cannot replace it: the next one tells the new time. A duty held bout by bout is keyed on its lead
 * row (`entityId: lead.id`): that one bout given to somebody else within the ten minutes drops the message for
 * the rest of the duty, as it drops its reminder (review n5). A leaf: the worker and its scheduler both
 * read it, and it reads neither.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchRefereeSkillIndex } from '../modules/matches/referee-assignment-index';
import { roundCodeFromMatchRow, roundCodeOrNull } from '../modules/matches/round-code.helper';
import type { NoticeEmailText } from '../modules/notifications/notice-texts/notice-texts';
import { refereeDutyMoved } from '../modules/notifications/notice-texts/referee-change-texts';
import { dutyWhen } from '../modules/notifications/notice-texts/session-when';
import {
  DUTY_BOUT_COLUMNS,
  type DutyOfUnit,
  groupAlertDuties,
  lockedRowsOfDuty,
} from '../modules/referees/duty-units';
import { type BoutStarts, dutyMoved, startOf } from '../modules/schedule/duty-moves';
import { readDutyStarts } from '../modules/schedule/duty-starts';
import { ALERT_SENT, type HeldAlert, hasFired, ringOf } from './duty-alert-rings';
import { WORKSHOP_MOVE_SETTLE_MS } from './workshop-move-notice';

/** Where the bouts of a duty were before the first move, and where the last retime left them. */
export interface DutyMove {
  from: BoutStarts;
  to: BoutStarts;
}

/** The message as the queue holds it. */
export interface HeldMove extends Pick<HeldAlert, 'finishedOn' | 'returnvalue'> {
  data?: { dutyMove?: DutyMove };
}

const sameStarts = (a: BoutStarts, b: BoutStarts): boolean => {
  const instant = (start: string | null | undefined) => (start ? Date.parse(start) : start);
  return [...Object.keys(a), ...Object.keys(b)].every((id) => instant(a[id]) === instant(b[id]));
};

/**
 * The move the message is to hold now that the bouts are at `now`, or null when nothing changed or nobody knows
 * where they were. A message that waits keeps its first "before". Once one was sent, its reader's plan is what it
 * found, unless the alert was set since: at a lock. One the worker dropped, or that failed, told nobody: its
 * "before" stands, so small moves that add up to 15 minutes are told (Zoé's Pool goes 14:00, 14:12, 14:24: she is
 * told of 14:24).
 */
export function moveOf(
  now: BoutStarts,
  held: HeldMove | null | undefined,
  alert: HeldAlert | null | undefined,
): DutyMove | null {
  const move = held?.data?.dutyMove;
  if (move && !hasFired(held)) return sameStarts(move.to, now) ? null : { ...move, to: now };
  const told = held?.returnvalue === ALERT_SENT ? move?.to : move?.from;
  const set = alert?.data?.boutStarts;
  const setSince = (alert?.timestamp ?? 0) > (held?.finishedOn ?? 0);
  const from = set && (setSince || !told) ? set : told;
  return !from || sameStarts(from, now) ? null : { from, to: now };
}

/**
 * How long the message waits: ten minutes for the moves to stop, and never past the reminder of the new start:
 * the tenth minute before it, or the reader's lead when it is longer (review n1). Zoé, whose reminder rings 15
 * minutes before, sees her Pool moved at 13:20 from 14:00 to 13:40: the message goes at 13:25, with the reminder,
 * which then gives way. Bouts moved to a near time are told at once.
 */
export const moveDelayMs = (next: string | null, now: Date, leadMinutes: number): number =>
  next === null
    ? WORKSHOP_MOVE_SETTLE_MS
    : Math.min(
        WORKSHOP_MOVE_SETTLE_MS,
        Math.max(
          0,
          Date.parse(next) -
            Math.max(WORKSHOP_MOVE_SETTLE_MS, leadMinutes * 60_000) -
            now.getTime(),
        ),
      );

/** One `pools` embed: named twice, one of the two is dropped. */
export const MOVED_DUTY_COLUMNS =
  'id, person_id, role, pool_id, match_id, events ( timezone ), ' +
  'pools ( name, phases ( tournaments ( name ) ) ), ' +
  `matches ( match_number_label, ${DUTY_BOUT_COLUMNS}, pools ( name, sort_order ), ` +
  'bracket_slots ( round ), swiss_rounds ( round_number ), ' +
  'phases ( config_json, tournaments ( name, weapon ) ) )';

interface InPhase {
  phases?: { tournaments?: { name?: string | null } | null } | null;
}
interface PoolRow extends InPhase {
  name?: string | null;
}
interface MovedDutyRow extends DutyOfUnit, Record<string, unknown> {
  events?: { timezone?: string | null } | null;
  pools?: PoolRow | null;
  matches?: (InPhase & { pools?: PoolRow | null; swiss_round_id?: string | null }) | null;
}

/** "Longsword Open · Pool 3", as the board names a unit: a Pool, `LSW-S3`, `LSW-B-SF-M1`. */
function unitOf({ pools, matches }: MovedDutyRow): string {
  const pool = pools ?? matches?.pools;
  const code = matches?.swiss_round_id
    ? roundCodeFromMatchRow({ ...matches, match_number_label: null })
    : roundCodeOrNull(matches);
  const tournament = (pools ?? matches)?.phases?.tournaments?.name;
  return [tournament, pool?.name ?? code].filter(Boolean).join(' · ');
}

/**
 * `text`: null when the message is not to go. `starts`: where the bouts are; null when none is left. `next`: the
 * start it tells, as the reminder reads it.
 */
export interface MovedDuty {
  text: NoticeEmailText | null;
  starts: BoutStarts | null;
  next: string | null;
}
const NOTHING: MovedDuty = { text: null, starts: null, next: null };

/**
 * The duty of this row as it stands, and the message to send now: none when no bout of it waits, when they are
 * where they were before the first move or within 15 minutes of it, or when their new start is ten minutes gone.
 * A read that fails throws: no message is better than a wrong one.
 */
export async function dutyAsItStands(
  db: SupabaseClient,
  dutyId: string,
  from: BoutStarts,
  now: Date,
): Promise<MovedDuty> {
  const { data, error } = await db
    .from('referee_assignments')
    .select(MOVED_DUTY_COLUMNS)
    .eq('id', dutyId)
    .maybeSingle();
  if (error) throw new Error(`Moved duty ${dutyId} unreadable: ${error.message}`);
  if (!data) return NOTHING;
  const row = data as unknown as MovedDutyRow;
  const rows = await lockedRowsOfDuty(db, row, MOVED_DUTY_COLUMNS);
  const live = groupAlertDuties(rows).flatMap((duty) => duty.live);
  const starts = await readDutyStarts(
    db,
    live.map((duty) => ({ id: duty.id, matchId: duty.match_id, poolId: duty.pool_id })),
  );
  const ring = ringOf(live, starts);
  if (!ring) return NOTHING;
  const { next, underWay, boutStarts } = ring;
  const longGone = next !== null && Date.parse(next) + WORKSHOP_MOVE_SETTLE_MS < now.getTime();
  if (longGone || !dutyMoved(from, ring)) return { text: null, starts: boutStarts, next };
  const role = (await fetchRefereeSkillIndex(db, [row.role ?? ''])).get(row.role ?? '')?.name;
  const unit = role ? `${unitOf(row)} (${role})` : unitOf(row);
  const seen = { was: startOf(from, ring), now: now.toISOString() };
  const when = next && dutyWhen(next, row.events?.timezone, seen);
  return { text: refereeDutyMoved(unit, underWay, when || null), starts: boutStarts, next };
}
