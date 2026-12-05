import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

/** One place of a team's Order: the number that comes on there, and who holds it. */
const orderPlaceSchema = z
  .object({
    /** The Slot number. */
    position: z.number().int().min(1).max(10),
    /** The member's row of the team; null when the number has no named member. */
    teamSlotId: z.uuid().nullable(),
  })
  .strict();

/** A team's Order: place n is `places[n - 1]`. */
const teamOrderSchema = z
  .object({
    teamId: z.uuid(),
    places: z.array(orderPlaceSchema).min(1).max(10),
  })
  .strict();

/**
 * A team Match's declared orders (0301): both teams' Orders in one request (the pair), or the skip
 * ("Start without orders"). No tap time: the first pair the server receives counts (ruling 1255).
 */
export const createOrdersSchema = z
  .object({
    /**
     * The pad's id of the pair, or of the skip. A pair's resend with it answers the stored pair. A
     * skip is never stored under its id: its resend runs every check again (its mark is written
     * once).
     */
    clientUuid: z.uuid(),
    /** Both teams' Orders, red's first as the pad sends them. Null or absent: none (a skip). */
    teams: z.array(teamOrderSchema).length(2).nullable().optional(),
    /** "Start without orders": the organiser's mark, and no pair. Null or absent: a pair. */
    skip: z.literal(true).nullable().optional(),
    /**
     * The `clientUuid` of the pair this one replaces ("Enter again", ruling 1253). Null or absent:
     * none. Null is taken here, on `teams` and on `skip`: the pad sends every optional field as an
     * explicit null (`sync.ts`), and Zod's `.optional()` alone refuses one.
     */
    replaces: z.uuid().nullable().optional(),
  })
  .strict()
  .refine((d) => (d.teams == null) !== (d.skip == null), {
    message: 'Send exactly one of teams and skip',
    path: ['teams'],
  });

export class CreateOrdersDto extends createZodDto(createOrdersSchema) {}
