import { barDay, barInstant, poolBarKey, type TimeWindowMs } from '@myclash/schedule-core';
import { hhmmToMinutes } from './programme-block-slots';
import type { PoolBarRow } from './schedule-types';

/**
 * The Pool-phase bars as instants, keyed by Tournament and pool round (`poolBarKey`, 0314): what
 * `blockSpans` stretches a Pool by
 * (operator, 2026-11-27). The board's person check and its live referee check both read it.
 *
 * A bar's HH:MM is on the Event's clock (`barDay` / `barInstant`, the one owner of "a bar →
 * instants", ruling 414); an end of 24:00 lands on the next day's midnight. `firstDay` is the
 * Event's first day: a board that has not loaded its Event has no day and no bout either, so
 * it has no bar. The board reads its bars from `GET /events/:id/programme`, whose times are
 * Postgres `TIME` columns (`event_programme_blocks`, migration 0028) and whose day index is the
 * Event's own: such a bar always places. The guard below is the type's null, left quiet for that
 * reason — a bar that cannot be placed is left out rather than read as midnight.
 *
 * Pure: no React, no I/O.
 */
export function poolBarWindows(
  bars: readonly PoolBarRow[],
  firstDay: string | undefined,
  tz: string,
): Map<string, TimeWindowMs[]> {
  const byTournament = new Map<string, TimeWindowMs[]>();
  if (!firstDay) return byTournament;
  for (const bar of bars) {
    const day = barDay(firstDay, bar.dayIndex);
    const start = day && barInstant(day, hhmmToMinutes(bar.startTime), tz);
    const end = day && barInstant(day, hhmmToMinutes(bar.endTime), tz);
    if (!start || !end) continue;
    const window = { startMs: Date.parse(start), endMs: Date.parse(end) };
    const key = poolBarKey(bar.competitionId, bar.competitionRound);
    byTournament.set(key, [...(byTournament.get(key) ?? []), window]);
  }
  return byTournament;
}
