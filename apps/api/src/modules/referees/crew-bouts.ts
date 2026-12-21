/**
 * crew-bouts.ts — which bouts of a board unit one person's crew write covers (rulings 1064, 1068,
 * 1072).
 *
 * The picker, Assign, the Pools page's Pool strip and the assistant all ask here, so what is judged
 * is what is written:
 *   - a bout that has started keeps the referee it had, so it is never in the write;
 *   - in a real Pool, a bout the person fights is left out (hard rule 8): she may referee the rest of
 *     her own Pool, once the organiser confirms. In a Swiss round it is judged, and refuses.
 * A voided bout is no bout. A bracket bout is a unit of one bout: writing it is a correction, allowed
 * on a bout that has started, as on the bracket page.
 *
 * Pure: no I/O.
 */
import { hasBeenFought } from '../matches/fought-match';
import type { AssignmentBoardPool } from './assignment-board.service';

export interface CrewBouts {
  /** The bouts the write covers. */
  free: string[];
  /** The bouts left out because the person fights them. */
  own: string[];
  /** The bouts left out because they have started. */
  started: string[];
}

/** Whether somebody on these bouts is on every live bout of the unit: a crew of the whole of it. */
export const holdsWholeUnit = (
  unit: Pick<AssignmentBoardPool, 'matches'>,
  held: ReadonlySet<string>,
): boolean => unit.matches.every((bout) => bout.status === 'voided' || held.has(bout.id));

/**
 * A duty left on a voided bout is no duty: no place shows it, and it books nobody. A duty on a whole
 * Pool is on its other bouts.
 */
export const isOnVoidedBout = (
  unit: Pick<AssignmentBoardPool, 'matches'>,
  duty: { match_id: string | null },
): boolean =>
  duty.match_id !== null &&
  unit.matches.some((bout) => bout.id === duty.match_id && bout.status === 'voided');

/** Running, paused or completed (`FOUGHT_STATUSES`). Never asked of a voided bout. */
export const hasStarted = (bout: { status?: string }): boolean =>
  hasBeenFought(bout.status ?? 'scheduled', null);

export type Progress = 'waiting' | 'started' | 'over';

/**
 * Where the crew of these bouts stands. One owner for the plan of auto-assign and the worker's check of
 * a new name: 'waiting' while none has started, 'over' when all are completed. A voided bout is no
 * bout, and no bout at all waits.
 */
export function progressOf(bouts: readonly { status?: string }[]): Progress {
  const live = bouts.filter((bout) => bout.status !== 'voided');
  if (!live.some(hasStarted)) return 'waiting';
  return live.every((bout) => bout.status === 'completed') ? 'over' : 'started';
}

/** Whether something of a duty on these bouts is still to come: a live bout waits, or none is there yet. */
export function isToCome(bouts: readonly { status?: string }[]): boolean {
  const live = bouts.filter((bout) => bout.status !== 'voided');
  return live.length === 0 || live.some((bout) => !hasStarted(bout));
}

/**
 * Every live bout of the unit has started: nothing on its card changes a referee any more (ruling
 * 1068). One bout is corrected on its own, on the page of its phase.
 */
export function everyBoutStarted(unit: Pick<AssignmentBoardPool, 'matches'>): boolean {
  const live = unit.matches.filter((bout) => bout.status !== 'voided');
  return live.length > 0 && live.every(hasStarted);
}

/** `only`: the write is about these bouts of the unit and no other (its empty ones, ruling 1072). */
export function crewBouts(
  unit: Pick<AssignmentBoardPool, 'kind' | 'matches'>,
  fights: ReadonlySet<string>,
  only?: ReadonlySet<string>,
): CrewBouts {
  const kind = unit.kind ?? 'pool';
  const live = unit.matches.filter(
    (bout) => bout.status !== 'voided' && (only === undefined || only.has(bout.id)),
  );
  if (kind !== 'pool' && kind !== 'swiss') {
    return { free: unit.matches.map((bout) => bout.id), own: [], started: [] };
  }
  const waiting = live.filter((bout) => !hasStarted(bout)).map((bout) => bout.id);
  const isOwn = (id: string) => kind === 'pool' && fights.has(id);
  return {
    free: waiting.filter((id) => !isOwn(id)),
    own: waiting.filter(isOwn),
    started: live.filter(hasStarted).map((bout) => bout.id),
  };
}
