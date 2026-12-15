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
