import { ConflictException } from '@nestjs/common';
import { BOUT_STARTED_CODE } from '@myclash/types';

/** Is this the refusal below? Its 409 is not the one of a piste already busy. */
export function isBoutStarted(err: unknown): boolean {
  if (!(err instanceof ConflictException)) return false;
  return (err.getResponse() as { code?: unknown }).code === BOUT_STARTED_CODE;
}

/**
 * The refusal to move bouts that have started, by its code: every screen says it in the reader's
 * language (`failureMessage`), and re-reads the schedule. `landed` is for a bout that started while
 * the batch was written: how many of its rows were saved.
 */
export function boutStarted(
  count: number,
  landed?: { applied: number; total: number },
): ConflictException {
  return new ConflictException({
    message: 'A bout that has started keeps its piste and its time. Reload the schedule.',
    code: BOUT_STARTED_CODE,
    count,
    ...landed,
  });
}
