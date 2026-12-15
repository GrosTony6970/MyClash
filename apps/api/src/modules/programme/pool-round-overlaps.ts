/**
 * A Pools bar of round n + 1 that starts before round n's bar ends (S2 part 2, call 6): its
 * Fighters are not known until round n is over, so the plan cannot hold. "Generate programme"
 * says so and places the bouts anyway: a warning, never a refusal.
 */
import type { BlockWarning } from '@myclash/types';

/** A Pools bar as the generator left it. */
export interface PoolBarSpan {
  id: string;
  tournamentId: string;
  round: number;
  dayIndex: number;
  /** `HH:MM` or `HH:MM:SS` on the Event's clock. */
  start: string;
  end: string;
}

const minuteOf = (time: string): number => {
  const [hours, minutes] = time.split(':').map(Number);
  return (hours ?? 0) * 60 + (minutes ?? 0);
};

/** A bar's edge as one number: its day first, then its minute. */
const at = (dayIndex: number, time: string): number => dayIndex * 1440 + minuteOf(time);

/** Each bar of a round that starts before the last bar of the round before it ends. */
export function poolRoundOverlaps(bars: readonly PoolBarSpan[]): PoolBarSpan[] {
  const endOf = new Map<string, number>();
  for (const bar of bars) {
    const key = `${bar.tournamentId}:${bar.round}`;
    endOf.set(key, Math.max(endOf.get(key) ?? -Infinity, at(bar.dayIndex, bar.end)));
  }
  return bars.filter((bar) => {
    const before = endOf.get(`${bar.tournamentId}:${bar.round - 1}`);
    return before !== undefined && at(bar.dayIndex, bar.start) < before;
  });
}

/** The warning of each Pools bar that starts before its round before ends. */
export function poolRoundOverlapWarnings(bars: readonly PoolBarSpan[]): BlockWarning[] {
  return poolRoundOverlaps(bars).map((bar) => ({
    blockId: bar.id,
    code: 'pool_round_overlaps' as const,
    message: `Pool round ${bar.round} starts before round ${bar.round - 1} ends`,
    suggestedEndTime: bar.end.slice(0, 5),
    overflowMinutes: 0,
  }));
}

/** The Pools bars of a programme read, each with the times Generate wrote, else its stored ones. */
export function poolBarsAfter(
  rows: readonly unknown[],
  realized: ReadonlyMap<string, { start: string; end: string }>,
): PoolBarSpan[] {
  return (rows as Array<Record<string, unknown>>).flatMap((row) => {
    const id = row['id'] as string;
    const tournamentId = row['competition_id'] as string | null;
    if (row['block_type'] !== 'competition' || row['competition_phase'] !== 'pool') return [];
    if (!tournamentId) return [];
    const times = realized.get(id) ?? {
      start: row['start_time'] as string,
      end: row['end_time'] as string,
    };
    const round = (row['competition_round'] as number | null) ?? 1;
    return [{ id, tournamentId, round, dayIndex: row['day_index'] as number, ...times }];
  });
}
