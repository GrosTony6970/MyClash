import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

/**
 * Prepare a pool round (S2 part 2, Task 10): a number of Pools, or a Pool size, at most one. With
 * neither, Pools of about eight, as Generate Pools.
 */
export const prepareRoundSchema = z
  .object({
    poolCount: z.number().int().min(1).max(500).optional(),
    targetSize: z.number().int().min(2).max(500).optional(),
  })
  .strict()
  .refine((body) => body.poolCount === undefined || body.targetSize === undefined, {
    message: 'A number of Pools or a Pool size, not both',
  });
export class PrepareRoundDto extends createZodDto(prepareRoundSchema) {}

/**
 * Draw a pool round (S2 part 2, Task 11): how the new Pools are made, what is kept apart, the names
 * picked for a tie at the cut, and a size read only when nothing is prepared. `again` draws a round
 * drawn before: the `drawnAt` the page read, and the count of fought bouts it discards (its owner).
 */
export const drawRoundSchema = z
  .object({
    how: z.enum(['balanced', 'by-strength']),
    keepMetApart: z.boolean(),
    keepClubsApart: z.boolean(),
    tiePick: z.array(z.uuid()).max(500).optional(),
    poolCount: z.number().int().min(1).max(500).optional(),
    targetSize: z.number().int().min(2).max(500).optional(),
    again: z
      .object({
        drawnAt: z.string().min(1),
        discardScoredResults: z.number().int().min(0).optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .refine((body) => body.poolCount === undefined || body.targetSize === undefined, {
    message: 'A number of Pools or a Pool size, not both',
  });
export class DrawRoundDto extends createZodDto(drawRoundSchema) {}

/** A reserve takes a seat of a pool round (S2 part 2, Task 13): the reserve the page offered. */
export const replaceSeatSchema = z.object({ reserveId: z.uuid() }).strict();
export class ReplaceSeatDto extends createZodDto(replaceSeatSchema) {}
