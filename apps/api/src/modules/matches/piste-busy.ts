import { ConflictException } from '@nestjs/common';
import { PISTE_BUSY_CODE } from '@myclash/types';
import type { LiceCollision } from './lice-occupancy';

/** Is it the refusal below? The placement owner has other 409s: a bout started, a day that is over. */
export function isPisteBusy(err: unknown): boolean {
  if (!(err instanceof ConflictException)) return false;
  return (err.getResponse() as { code?: unknown }).code === PISTE_BUSY_CODE;
}

/**
 * The refusal of a bout on a piste already busy, by its code. The sentence is for a reader without a
 * translation, and names no bout: this owner has ids only, and an id tells an organiser nothing. The
 * facts carry the ids, for a screen that knows the bouts (the schedule board) to name them.
 */
export function pisteBusy(
  collisions: readonly LiceCollision[],
  pendingId: string,
): ConflictException {
  const [first] = collisions;
  const more =
    collisions.length > 1 ? ` (and ${collisions.length - 1} more on this placement)` : '';
  return new ConflictException({
    message:
      `Piste already busy: this bout overlaps another one on the same piste at the same time${more}. ` +
      'Move one of them, or clear the piste first.',
    code: PISTE_BUSY_CODE,
    matchId: first?.matchId === pendingId ? null : (first?.matchId ?? null),
    conflictingMatchId: first?.conflictingMatchId ?? null,
    liceId: first?.liceId ?? null,
    count: collisions.length,
  });
}
