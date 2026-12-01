import { failureCode, type ApiFailure } from '@myclash/api-client';

type Translate = (key: string, values?: Record<string, string>) => string;

/**
 * A batch of placements that landed in part, in the reader's language: how many landed, of how many.
 *
 * The API writes a batch row by row. A row the database refuses answers `database_refused` with the
 * two counts beside it, and that code's shared sentence says nothing of the rows that landed. Null
 * for any other failure, and for a batch where none landed: the shared sentence is true of those.
 */
export function partlyPlacedRefusal(failure: ApiFailure, t: Translate): string | null {
  if (failureCode(failure) !== 'database_refused' || failure.kind !== 'http') return null;
  const { applied, total } = failure.details ?? {};
  if (typeof applied !== 'number' || typeof total !== 'number' || applied === 0) return null;
  return t('organizer.schedulePage.grid.partlyPlaced', {
    applied: String(applied),
    total: String(total),
  });
}
