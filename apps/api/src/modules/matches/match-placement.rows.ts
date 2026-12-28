import { hasStartedStatus } from '@myclash/types';
import type { MatchPlacement } from './match-placement.service';

/** The rows of a batch as the placement owner reads them, and what it asks of each. */

export interface StoredMatch {
  id: string;
  phase_id: string;
  planned_duration_override_minutes: number | null;
}

export interface OccupantRow extends StoredMatch {
  lice_id: string | null;
  scheduled_at: string | null;
}

/** A Match of the batch, as it sits now. */
export interface BatchRow extends OccupantRow {
  status: string;
}

/** A bout that has started on a piste, at a time, keeps both. One fought with no piste or no time
 *  has no place to keep: it can be given one. */
export function keepsItsPlace(row: BatchRow | undefined): boolean {
  if (!row || !hasStartedStatus(row.status)) return false;
  return row.lice_id !== null && row.scheduled_at !== null;
}

const instantOf = (iso: string | null) => (iso ? Date.parse(iso) : null);

/** Does the Match keep its time and its length? */
export function keepsItsWindow(placement: MatchPlacement, row: BatchRow): boolean {
  const length = placement.plannedDurationOverrideMinutes;
  return (
    instantOf(placement.scheduledAt) === instantOf(row.scheduled_at) &&
    (length === undefined || length === row.planned_duration_override_minutes)
  );
}

/** Does this placement leave the Match exactly as it is? */
export function changesNothing(placement: MatchPlacement, row: BatchRow): boolean {
  return (placement.liceId || null) === row.lice_id && keepsItsWindow(placement, row);
}

/**
 * A placement holds a strip only when it names BOTH a piste and a time.
 *
 * Naming a piste without a time is a real half-step — "assign the pistes now,
 * fix the clock after" — and it cannot collide with anything. It is still a
 * Lice the caller chose, so it is still checked against the Event; only the
 * occupancy test needs both halves.
 */
export function occupiesAStrip(placement: MatchPlacement): boolean {
  return Boolean(placement.liceId) && Boolean(placement.scheduledAt);
}

/**
 * The id a proposed placement is known by while it is being checked.
 *
 * Only `createMatch` produces one, and only with `checkOnly`, so it never
 * reaches a write. Not a valid uuid, so it cannot equal a real Match id: the
 * batch excludes itself from the occupant list by id, and a placeholder that
 * collided with a real row would exclude the wrong one.
 */
export const PENDING_ID = '__pending__';

/**
 * What the length helper needs for one placement.
 *
 * The override the placement names wins over the row's, `null` included: a
 * batch that types a new length must be judged at the length it is about to
 * write, or six bouts growing from 5 to 7 minutes would be checked at 5 and
 * written at 7. With no key, the row's own override counts. A Match that does
 * not exist yet has no row, which is why `phaseId` is on the placement at all —
 * and no stored override either, so it takes the sheet's length.
 */
export function lengthInputFor(placement: MatchPlacement, stored: Map<string, StoredMatch>) {
  const id = placement.matchId ?? PENDING_ID;
  return {
    id,
    phaseId: placement.phaseId ?? (stored.get(id)?.phase_id as string),
    plannedDurationOverrideMinutes:
      placement.plannedDurationOverrideMinutes !== undefined
        ? placement.plannedDurationOverrideMinutes
        : (stored.get(id)?.planned_duration_override_minutes ?? null),
  };
}
