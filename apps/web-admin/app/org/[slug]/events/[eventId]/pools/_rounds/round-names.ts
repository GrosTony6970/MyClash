import { nameOrUnknown } from '@myclash/ui';

type Translate = Parameters<typeof nameOrUnknown>[2];

interface Named {
  sideId: string;
  name: string | null;
}

/**
 * The names a pool round's notes say (S2 part 2, Task 16): a Fighter by the seats of every round
 * and the list of those with none, a Pool by its name. A tie and "no longer agrees" name Fighters
 * of the round before and of the round shown, so every round's Pools are read. Never an id on
 * screen: a name not read says "unknown".
 */
export function namesOf(
  read: { pools: ReadonlyArray<{ id: string; name: string; members: readonly Named[] }> } | null,
  unassigned: readonly Named[],
  t: Translate,
) {
  const fighters = new Map<string, string>();
  for (const seat of [...(read?.pools ?? []).flatMap((pool) => pool.members), ...unassigned]) {
    if (seat.name) fighters.set(seat.sideId, seat.name);
  }
  const pools = new Map((read?.pools ?? []).map((pool) => [pool.id, pool.name]));
  return {
    nameOf: (id: string) => nameOrUnknown(fighters.get(id) ?? null, 'fighter', t),
    poolNameOf: (id: string) => pools.get(id) ?? null,
  };
}
