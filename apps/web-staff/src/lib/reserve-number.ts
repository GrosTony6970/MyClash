/**
 * The number a Reserve goes on as (slice 2b; rulings 1187, 1191, 1204, 1282; slice 5 call 11),
 * pure. One owner: the queue decides it as it writes the change (`turnFor`), and the picker shows
 * the same rule as a preview (`lib/fighter-picker.ts`).
 */
import { firstNumberOf, onPisteOf, type TeamOrder } from '@myclash/types/lineups';
import type { UnionRow } from '../offline/kept-lineups';

/** The first number a member took in this Match (ruling 1282); owned by `@myclash/types/lineups`. */
export { firstNumberOf };

/** The number the team's declared Order gives this member; null with no Order or no place of hers. */
export function declaredNumberOf(
  order: TeamOrder | null,
  teamSlotId: string | null,
): number | null {
  if (order === null || teamSlotId === null) return null;
  return order.places.find((place) => place.teamSlotId === teamSlotId)?.position ?? null;
}

/**
 * The number a Reserve goes on as, from the rows her pick stands on (the union without the change
 * it rewrites): the first number she took in this Match (ruling 1282), else the number the team's
 * declared Order gives her (slice 5, call 11), else the number of the Fighter who leaves (rulings
 * 1191, 1204: 1 with nobody on). On a rewrite the Fighter who leaves is the one on before the
 * corrected change (ruling 1187). `order` is REQUIRED (null: none): a number written with no order
 * by a caller that forgot it would be permanent (ruling 1178).
 */
export function reserveNumberOf(
  standing: readonly UnionRow[],
  teamId: string,
  teamSlotId: string | null,
  order: TeamOrder | null,
): number {
  const taken = teamSlotId === null ? null : firstNumberOf(standing, teamId, teamSlotId);
  return taken ?? declaredNumberOf(order, teamSlotId) ?? onPisteOf(standing, teamId)?.position ?? 1;
}
