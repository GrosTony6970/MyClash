/**
 * Each Registration's Pool of the last pool round it sits in (S2 part 2, Task 19): a Fighter of round
 * 2 has a seat in round 1 too, and her card names the Pool she fights in now. The read selects
 * `registration_id, pools ( name, phases ( round ) )`: `LAST_ROUND_POOL_SELECT`.
 */
export const LAST_ROUND_POOL_SELECT = 'registration_id, pools ( name, phases ( round ) )';

type Row = Record<string, unknown>;
const one = (value: unknown): Row | null =>
  ((Array.isArray(value) ? value[0] : value) as Row | null | undefined) ?? null;

export function lastRoundPoolNames(rows: readonly Row[]): Map<string, string | null> {
  const best = new Map<string, { round: number; name: string | null }>();
  for (const row of rows) {
    const pool = one(row['pools']);
    const round = (one(pool?.['phases'])?.['round'] as number | null | undefined) ?? 1;
    const id = String(row['registration_id']);
    const held = best.get(id);
    if (!held || round > held.round) {
      best.set(id, { round, name: (pool?.['name'] as string | undefined) ?? null });
    }
  }
  return new Map([...best].map(([id, seat]) => [id, seat.name]));
}
