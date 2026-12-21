/**
 * duty-alert-rings.ts — is a referee duty's "starting soon" set? (operator ruling 221). The ONE
 * owner of that rule: the referee's own alert and his followers' both ask it, at every door (the
 * lock, a retime of the duty's bouts, a change of a follow).
 *
 * Pool 3 starts at 10:00 and Paul's phone rang at 9:50. The organiser moves the last bout of the
 * Pool at 9:55, or locks the board a second time: nothing changed for Paul, and his phone stays
 * quiet. The Pool moves to 10:20: it rings again, at 10:10. A final placed at 13:55 for 14:00
 * rings at once: nobody was told of it yet.
 *
 * The memory is the alert that fired. A duty alert that completed stays in the queue for a day
 * after its minute (`DUTY_ALERT_KEPT`), with the start it was set for and what the worker answered. One that was
 * SENT is not sent again for the same start. One the send gate DROPPED (a draft's, an unlocked
 * duty's) rang for nobody, so the next door sets it again. So did one that FAILED (ruling 237):
 * a job fails before any phone rings, or when none could be reached (`push-delivery.ts`; a dead
 * address fails nothing). No job at all is no memory: the alert is set.
 *
 * A duty rings before its next bout that waits: its first one, or, once it is under way, the earliest
 * of those left. Marc refereed bout 2 in the morning and is given bouts 8 to 10: his phone rings before
 * bout 8. But whoever is at work is not called to the bout that follows: once an alert rang, a duty
 * under way rings again only when it holds a bout that alert did not know, or when the bouts left moved
 * by 15 minutes or more since it rang (ruling 1073, `duty-moves.ts`): the last five bouts of Pool 3 go
 * from 11:30 to 15:00, and Paul's phone rings at 14:50. A ring ten minutes late calls nobody. A start
 * that has passed rings for nobody: a delay cannot be negative, so its alert would be sent at once, as
 * "starting soon". A second lock at midday is quiet for the morning's duties.
 *
 * The queue holds ONE alert per duty and reader (`dutyAlertKey`: the unit, the role, the person). So a
 * swap, a bout given away or a Pool written again bout by bout finds the alert of before, waiting or
 * rung, whatever rows hold the duty now.
 *
 * Named, not closed. Move and undo: a duty moved from 10:00 to 10:20 after its alert rang has
 * its record replaced by the 10:10 alert; moved back, it rings again for 10:00. A record older
 * than a day is gone. An alert is set at a lock, at a retime and at a change of a follow, never as a bout
 * ends: only bout 6 goes to the afternoon, and nothing rings before it while bouts 7 to 10 go on.
 */
import { dutyMoved, type BoutStarts } from '../modules/schedule/duty-moves';
import type { DutyStart } from '../modules/schedule/duty-starts';

/** What the worker answers for a job: BullMQ keeps it as the job's `returnvalue`. */
export const ALERT_SENT = 'sent';
export const ALERT_DROPPED = 'dropped';
export type AlertOutcome = typeof ALERT_SENT | typeof ALERT_DROPPED;

/** How long a duty alert that completed stays in the queue: the memory of what it rang for. */
export const DUTY_ALERT_KEPT = { age: 86_400 };

/** What the queue holds under an alert's id, as far as the rule reads it. */
export interface HeldAlert {
  /** Set once the job fired, whatever came of it. */
  finishedOn?: number;
  /** When it was set. */
  timestamp?: number;
  returnvalue?: unknown;
  data?: { startsAt?: string | null; boutStarts?: BoutStarts };
}

/** Some duties, named for a log line: the first, and how many more. */
export const namedDuties = (duties: ReadonlyArray<{ id: string }>): string =>
  `${duties[0]?.id}${duties.length > 1 ? ` and ${duties.length - 1} more` : ''}`;

/** One duty as its alert reads it, over the rows that hold it. */
export interface DutyRing<Row> extends DutyStart {
  /** The row of the bout it rings before: the alert is about this one, checked again as it fires. */
  row: Row;
}

/** `rows`: the live rows of one duty; null when there is none. */
export function ringOf<Row extends { id: string }>(
  rows: readonly Row[],
  startOf: ReadonlyMap<string, DutyStart>,
): DutyRing<Row> | null {
  const starts = rows.flatMap((row) => {
    const start = startOf.get(row.id);
    return start ? [{ row, ...start }] : [];
  });
  const at = ({ next }: DutyStart) => (next === null ? Infinity : Date.parse(next));
  const [first] = [...starts].sort((a, b) => at(a) - at(b) || (a.row.id < b.row.id ? -1 : 1));
  if (!first) return null;
  return {
    row: first.row,
    next: first.next,
    underWay: starts.some((one) => one.underWay),
    boutStarts: Object.assign(
      {},
      ...starts.map((one) => one.boutStarts),
    ) as DutyStart['boutStarts'],
    waiting: [...new Set(starts.flatMap((one) => one.waiting))],
  };
}

/** Set the alert, keep what is held, or remove one that still waits. */
export type DutyAlertStep = 'set' | 'keep' | 'remove';

/** Has this job fired? One that has not still waits for its minute. */
export const hasFired = (held: Pick<HeldAlert, 'finishedOn'> | null | undefined): boolean =>
  Boolean(held?.finishedOn);

export function dutyAlertStep(
  duty: DutyStart,
  now: Date,
  held: HeldAlert | null | undefined,
): DutyAlertStep {
  const start = duty.next === null ? NaN : Date.parse(duty.next);
  if (!(start > now.getTime())) return 'remove';
  // Only an alert the worker answered it had sent rang for somebody.
  const rang = held?.returnvalue === ALERT_SENT ? held.data : undefined;
  if (!rang?.startsAt) return 'set';
  if (Date.parse(rang.startsAt) === start) return 'keep';
  const told = rang.boutStarts ?? {};
  const knewThem = Object.keys(duty.boutStarts).every((id) => Object.hasOwn(told, id));
  return duty.underWay && knewThem && !dutyMoved(told, duty) ? 'keep' : 'set';
}
