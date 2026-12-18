import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { POOL_SIZES } from '@myclash/types/tournament-format';

const ONE_SIZE = {
  message: 'A number of Pools or a Pool size, not both',
};
const oneSize = (body: { poolCount?: number; targetSize?: number }) =>
  body.poolCount === undefined || body.targetSize === undefined;

/** The Lower level's Pools of a round with levels (S2 part 3): a number of Pools, or a size. */
const lowerSizeSchema = z
  .object({
    poolCount: z.number().int().min(1).max(500).optional(),
    targetSize: z.number().int().min(POOL_SIZES.min).max(POOL_SIZES.max).optional(),
  })
  .strict()
  .refine(oneSize, ONE_SIZE);

/**
 * Prepare a pool round (S2 part 2, Task 10): a number of Pools, or a Pool size, at most one. With
 * neither, Pools of about eight, as Generate Pools. In a round with levels the pair is the Upper
 * level's, and `lower` the Lower level's (S2 part 3).
 */
export const prepareRoundSchema = z
  .object({
    poolCount: z.number().int().min(1).max(500).optional(),
    targetSize: z.number().int().min(POOL_SIZES.min).max(POOL_SIZES.max).optional(),
    lower: lowerSizeSchema.optional(),
  })
  .strict()
  .refine(oneSize, ONE_SIZE);
export class PrepareRoundDto extends createZodDto(prepareRoundSchema) {}

/**
 * Draw a pool round (S2 part 2, Task 11): how the new Pools are made, what is kept apart, the names
 * picked for the ties at the cut, one pick per part read, line by line (S2 part 3, `tiePicks`), and
 * sizes read only when nothing is prepared. `again` draws a round drawn before: the `drawnAt` the
 * page read, and the count of fought bouts it discards (its owner).
 */
export const drawRoundSchema = z
  .object({
    // At random: the field shuffled by a seed the server draws (rulings 1428, 1429).
    how: z.enum(['balanced', 'by-strength', 'random']),
    keepMetApart: z.boolean(),
    keepClubsApart: z.boolean(),
    tiePicks: z.array(z.array(z.uuid()).max(500)).max(4).optional(),
    poolCount: z.number().int().min(1).max(500).optional(),
    targetSize: z.number().int().min(POOL_SIZES.min).max(POOL_SIZES.max).optional(),
    lower: lowerSizeSchema.optional(),
    again: z
      .object({
        drawnAt: z.string().min(1),
        discardScoredResults: z.number().int().min(0).optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .refine(oneSize, ONE_SIZE);
export class DrawRoundDto extends createZodDto(drawRoundSchema) {}

/**
 * A reserve takes a seat of a pool round (S2 part 2, Task 13): the reserve the page offered; with
 * `upId`, a move-up (S2 part 3, decision 59): that Lower Fighter takes the seat, the reserve hers.
 */
export const replaceSeatSchema = z
  .object({ reserveId: z.uuid(), upId: z.uuid().optional() })
  .strict();
export class ReplaceSeatDto extends createZodDto(replaceSeatSchema) {}
