import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

/**
 * Body for POST /api/v1/tournaments/:tournamentId/populate-bracket.
 *
 * The fill's choice (ruling 1393): `overall` seats the overall rank of the Pools; `by-pool-place`
 * seats every Pool's places in turn, Pool-mates kept apart in round 1. Strict: a request that
 * still names the "top N of each Pool" of ruling 1379 (gone with 1393) is refused.
 */
const populateBracketSchema = z
  .object({
    seedingMode: z.enum(['overall', 'by-pool-place']).optional(),
  })
  .strict();
export class PopulateBracketDto extends createZodDto(populateBracketSchema) {}

/**
 * The fill's choice a bracket's config holds (`populateSeedingMode`), read as the page reads it:
 * `by-pool-place`, else `overall`; nothing (or null) stored, nothing: the one owner of "a fill
 * has run". A `top-n-per-pool` stored before ruling 1393 fills by overall rank, so it reads, and
 * is written back, as `overall`.
 */
export function knownSeedingMode(stored: unknown): 'overall' | 'by-pool-place' | undefined {
  return stored === 'by-pool-place'
    ? 'by-pool-place'
    : stored === undefined || stored === null
      ? undefined
      : 'overall';
}
