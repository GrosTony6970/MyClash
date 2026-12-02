/**
 * The number a Reserve goes on as (slice 2b; rulings 1187, 1191, 1204, 1282), pure. One owner: the
 * queue decides it as it writes the change (`turnFor`), and the picker shows the same rule as a
 * preview (`lib/fighter-picker.ts`).
 */
import { onPisteOf } from '@myclash/types/lineups';
import type { UnionRow } from '../offline/kept-lineups';

/**
 * The first number a Reserve took in this Match (ruling 1282): the number of her row of the lowest
 * turn that is not voided (a reset or a re-fill voids the rows: she then starts fresh). Null when
 * she has taken none.
 */
export function firstNumberOf(
  rows: readonly UnionRow[],
  teamId: string,
  teamSlotId: string,
): number | null {
  let first: UnionRow | null = null;
  for (const row of rows) {
    if (row.teamId !== teamId || row.voided || row.teamSlotId !== teamSlotId) continue;
    if (first === null || row.turn < first.turn) first = row;
  }
  return first?.position ?? null;
}

/**
 * The number a Reserve goes on as, from the rows her pick stands on (the union without the change
 * it rewrites): the first number she took in this Match (ruling 1282), else the number of the
 * Fighter who leaves (rulings 1191, 1204: 1 with nobody on). On a rewrite the Fighter who leaves is
 * the one on before the corrected change (ruling 1187).
 */
export function reserveNumberOf(
  standing: readonly UnionRow[],
  teamId: string,
  teamSlotId: string | null,
): number {
  const taken = teamSlotId === null ? null : firstNumberOf(standing, teamId, teamSlotId);
  return taken ?? onPisteOf(standing, teamId)?.position ?? 1;
}
