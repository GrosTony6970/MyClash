import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

/**
 * An answer about entrants exactly level, best group first. `places`: one entrant a group is an order,
 * one group is "they share the place". `seats`: who takes the bracket seats, then who does not; `poolId`
 * names the Pool when they are level in their Pool only.
 */
const levelPickSchema = z
  .object({
    kind: z.enum(['seats', 'places']),
    groups: z.array(z.array(z.uuid()).min(1).max(1000)).min(1).max(1000),
    poolId: z.uuid().nullable().optional(),
  })
  .strict();
export class LevelPickDto extends createZodDto(levelPickSchema) {}
