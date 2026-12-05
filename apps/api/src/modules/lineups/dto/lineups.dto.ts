import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

/** Record who is on the piste for one team of a Match: a "Who starts?" pick, or a change. */
export const createLineupSchema = z
  .object({
    /** The pad's id of the tap: a resend with it answers the saved row. */
    clientUuid: z.uuid(),
    /** The team, a side of the Match. */
    teamId: z.uuid(),
    /** The changes of the team in the Match, counted from 1. */
    turn: z.number().int().min(1),
    /** The number on the piste. */
    position: z.number().int().min(1).max(10),
    /** The member's row of the team; null when the number has no named member. */
    teamSlotId: z.uuid().nullable(),
    /** The pad's time of the tap, and of this send. Only their difference is read. */
    occurredAt: z.iso.datetime(),
    /** Required: no pad of before sends a line-up. */
    sentAt: z.iso.datetime(),
    /**
     * The `clientUuid` of the pad's own earlier tap of this turn, which this one corrects. Null or
     * absent: no correction. Null is taken: the pad sends every optional field as an explicit null
     * (`sync.ts`), and Zod's `.optional()` alone refuses one.
     */
    rewrites: z.uuid().nullable().optional(),
    /**
     * The duel of a series of duels the pick is for: 1 to 10, and the extra one after a level
     * series (0302). Null or absent: a relay pick, or a pad of before slice 6.
     */
    duel: z.number().int().min(1).max(11).nullable().optional(),
  })
  .strict();

export class CreateLineupDto extends createZodDto(createLineupSchema) {}
