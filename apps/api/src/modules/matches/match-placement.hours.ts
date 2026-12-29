import type { Logger } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { assertInDayHours, readDayHours, spanOf } from '../schedule/day-hours-guard';
import { resolveMatchLengths } from '../schedule/match-lengths';
import { plannedLengthOf } from '../schedule/planned-length';
import { keepsItsWindow, lengthInputFor, PENDING_ID, type BatchRow } from './match-placement.rows';
import type { MatchPlacement } from './match-placement.service';

/**
 * Every bout given a time is inside the hours of its day (ruling 1878), a bout with no piste too. One
 * that keeps its time and its length is not asked: changing its piste alone places it nowhere new.
 */
export async function assertPlacementsInHours(
  db: SupabaseClient,
  eventId: string,
  stored: Map<string, BatchRow>,
  placements: readonly MatchPlacement[],
  logger: Pick<Logger, 'warn'>,
): Promise<void> {
  const timed = placements.filter((placement) => {
    const row = stored.get(placement.matchId ?? PENDING_ID);
    return placement.scheduledAt && !(row && keepsItsWindow(placement, row));
  });
  if (timed.length === 0) return;
  const { sheet, clock } = await readDayHours(db, eventId, logger);
  const lengths = await resolveMatchLengths(
    db,
    eventId,
    timed.map((placement) => lengthInputFor(placement, stored)),
    sheet,
  );
  assertInDayHours(
    sheet,
    timed.flatMap(({ matchId, scheduledAt }) => {
      const minutes = plannedLengthOf(lengths, matchId ?? PENDING_ID);
      return spanOf(scheduledAt as string, minutes, { kind: 'bout', matchId }, clock) ?? [];
    }),
  );
}
