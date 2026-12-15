import { BadRequestException, type Logger } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed } from '../../common/database-failed';
import { barDay, barInstant, readEventClock } from '../../common/event-clock';
import { poolBarKey } from '@myclash/schedule-core';

/**
 * A fighter's Pool ends no earlier than its programme block (operator, 2026-11-27).
 *
 * A Pool's span runs from its first placed bout to the planned end of its last
 * (`blockSpans`). The organiser's programme gives the Pool phase a longer bar —
 * 09:00 to 12:00 while the last bout ends at 11:33 — and the fighter's schedule header
 * already ends at the bar (`fightHeaderEnd`, ruling 2026-09-17). The Workshop clash line
 * read the bouts alone and said "09:00–11:33" under a header that said 12:00. Now the span
 * ends at the later of the two, so both say the same. This file reads the bars; the stretch
 * is `endWithBlock` in `@myclash/schedule-core` (`busy-blocks.ts`), the board's too.
 *
 * A plain function taking `db`, like `next-bout-end.ts`. No authorization — every caller
 * decides who may read before it calls.
 */

/** One Pool-phase programme bar, as instants. */
export interface BlockWindow {
  startMs: number;
  endMs: number;
}

interface BarRow {
  competition_id: string;
  competition_round: number | null;
  day_index: number;
  start_time: string;
  end_time: string;
}

/**
 * A bar's `HH:MM:SS` edge on `day` as an instant, through `barInstant`, the one owner of "a bar
 * → instants": a bar that runs to 24:00 ends at the next midnight. Null when it cannot be placed.
 */
function barEdge(day: string, time: string, zone: string): string | null {
  const [hours, minutes] = time.split(':').map(Number);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes)) return null;
  return barInstant(day, hours! * 60 + minutes!, zone);
}

/**
 * The Pool-phase bars of these Tournaments, keyed by Tournament and pool round (`poolBarKey`,
 * 0314): a round 1 Pool that overruns ends with round 1's bar, never with round 2's. No Tournament reads
 * nothing. A failed read is refused or a fault (`databaseFailed`), and a bar that cannot be
 * placed on the Event's clock is a 400 naming the Event (ruling 1138): read as "no bar", every
 * Pool would end at its last bout and its Fighters would look free while the bar still runs. An
 * Event that is gone is a 404 (`readEventClock`).
 */
export async function resolvePoolBlocks(
  db: SupabaseClient,
  logger: Pick<Logger, 'warn'>,
  eventId: string,
  tournamentIds: readonly string[],
): Promise<Map<string, BlockWindow[]>> {
  const byTournament = new Map<string, BlockWindow[]>();
  if (tournamentIds.length === 0) return byTournament;
  const [{ firstDay, zone }, { data, error }] = await Promise.all([
    readEventClock(db, eventId, logger),
    db
      .from('event_programme_blocks')
      .select('competition_id, competition_round, day_index, start_time, end_time')
      .eq('event_id', eventId)
      .eq('block_type', 'competition')
      .eq('competition_phase', 'pool')
      .in('competition_id', [...tournamentIds]),
  ]);
  if (error) throw databaseFailed('the read of event_programme_blocks', error);
  for (const row of (data ?? []) as BarRow[]) {
    const day = barDay(firstDay, row.day_index);
    const start = day && barEdge(day, row.start_time, zone);
    const end = day && barEdge(day, row.end_time, zone);
    if (!start || !end) {
      throw new BadRequestException(
        `A Pool bar of event ${eventId} on day ${row.day_index} cannot be placed`,
      );
    }
    const window = { startMs: Date.parse(start), endMs: Date.parse(end) };
    const key = poolBarKey(row.competition_id, row.competition_round);
    byTournament.set(key, [...(byTournament.get(key) ?? []), window]);
  }
  return byTournament;
}
