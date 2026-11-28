import type { TeamSpread } from '../phases/team-pool-draw';

/**
 * The team fields of a `generate_pools` action for a team Tournament. The draw seed goes with
 * `random` only: `teamDrawOf` refuses one with `seed` or `rating`. A spread the model got wrong
 * (missing, or none of the three words) is left out, and the Pool door refuses it by name, so the
 * draft fails with a reason.
 */
export function teamSpreadFields(
  spread: unknown,
  seed: number | undefined,
): { teamSpread?: TeamSpread; seed?: number } {
  if (spread === 'seed' || spread === 'rating') return { teamSpread: spread };
  if (spread === 'random')
    return seed === undefined ? { teamSpread: 'random' } : { teamSpread: 'random', seed };
  return {};
}
