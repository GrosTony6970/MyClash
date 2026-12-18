import type { PoolTier } from '@myclash/types/tournament-format';

/**
 * Each Registration's Pool of the last pool round it sits in (S2 part 2, Task 19): a Fighter of round
 * 2 has a seat in round 1 too, and her card names the Pool she fights in now, with its level in a
 * round with levels (S2 part 3). The read selects `registration_id, pools ( name, tier, phases (
 * round ) )`: `LAST_ROUND_POOL_SELECT`.
 */
export const LAST_ROUND_POOL_SELECT = 'registration_id, pools ( name, tier, phases ( round ) )';

/** Her Pool of the last round she sits in: its name, and its level (null when it has none). */
export interface LastRoundSeat {
  name: string | null;
  tier: PoolTier | null;
}

type Row = Record<string, unknown>;
const one = (value: unknown): Row | null =>
  ((Array.isArray(value) ? value[0] : value) as Row | null | undefined) ?? null;

/** `key`: the seat's column the map is keyed by; a team's seat (`team_id`) since ruling 1427. */
export function lastRoundSeats(
  rows: readonly Row[],
  key: 'registration_id' | 'team_id' = 'registration_id',
): Map<string, LastRoundSeat> {
  const best = new Map<string, LastRoundSeat & { round: number }>();
  for (const row of rows) {
    const pool = one(row['pools']);
    const round = (one(pool?.['phases'])?.['round'] as number | null | undefined) ?? 1;
    const id = String(row[key]);
    const held = best.get(id);
    if (!held || round > held.round) {
      best.set(id, {
        round,
        name: (pool?.['name'] as string | undefined) ?? null,
        tier: (pool?.['tier'] as PoolTier | null | undefined) ?? null,
      });
    }
  }
  return new Map([...best].map(([id, { name, tier }]) => [id, { name, tier }]));
}
