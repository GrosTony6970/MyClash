import { failureCode, type ApiFailure } from '@myclash/api-client';
import { BOUT_STARTED_CODE } from '@myclash/types';

type Translate = (key: string, values?: Record<string, string>) => string;

/**
 * A batch of placements that landed in part, in the reader's language: how many landed, of how many.
 *
 * The API writes a batch row by row. A row the database refuses answers `database_refused` with the
 * two counts beside it, and that code's shared sentence says nothing of the rows that landed. Null
 * for any other failure, and for a batch where none landed: the shared sentence is true of those.
 *
 * A bout that started while the batch was saved answers its own code (ruling 1851), with the counts.
 */
export function partlyPlacedRefusal(failure: ApiFailure, t: Translate): string | null {
  const code = failureCode(failure);
  if (failure.kind !== 'http') return null;
  if (code !== 'database_refused' && code !== BOUT_STARTED_CODE) return null;
  const { applied, total } = failure.details ?? {};
  if (typeof applied !== 'number' || typeof total !== 'number' || applied === 0) return null;
  const counts = { applied: String(applied), total: String(total) };
  return code === BOUT_STARTED_CODE
    ? t('organizer.schedulePage.grid.partlyPlacedStarted', counts)
    : t('organizer.schedulePage.grid.partlyPlaced', counts);
}
