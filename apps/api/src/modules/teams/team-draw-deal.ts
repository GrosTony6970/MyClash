import { snakeSeed } from '@myclash/rules/scheduling';

/**
 * `order` dealt in a snake into floor(n / size) teams (Team draw, slice 5): `snakeSeed` over the
 * first floor(n / size) · size ids, each id's seed its place in the order, so the snake keeps the
 * order it is handed (no rating). The last n mod size ids are left over. The member at place r
 * (0-based) of a team holds Slot number r + 1.
 */
export function dealTeams(
  order: readonly string[],
  size: number,
): { teams: string[][]; leftOver: string[] } {
  const count = size > 0 ? Math.floor(order.length / size) : 0;
  // `snakeSeed` throws on a count of 0: with no team, nobody is dealt.
  if (count === 0) return { teams: [], leftOver: [...order] };
  const dealt = order.slice(0, count * size);
  const teams: string[][] = Array.from({ length: count }, () => []);
  const entrants = dealt.map((entrantId, index) => ({
    entrantId,
    clubId: null,
    skillRating: null,
    seed: index + 1,
  }));
  for (const { poolIndex, entrantId } of snakeSeed(entrants, count)) {
    teams[poolIndex]!.push(entrantId);
  }
  return { teams, leftOver: order.slice(count * size) };
}
