import { z } from 'zod';

/**
 * Who was on the piste (`SlotStamp`), as a hit, a card and a protest send it. A pad of before sends
 * none. No range on `position`: a number no team has is cleared with its row and logged
 * (`slot-stamps.ts`), never a 400. The pad holds an entry it got a 400 for, and a held hit holds the
 * rest of its bout (ruling 1183).
 *
 * Not strict: a key of its own the stamp does not know is dropped, never a 400 (closing review
 * B-M1). An `OnPiste` (`onPisteOf`, `@myclash/types/lineups`) carries `name` and `removed` too, and
 * TypeScript lets it pass as a `SlotStamp`, so a pad that sends one keeps its hit. The body around
 * the stamp stays strict.
 */
export const slotStampSchema = z
  .object({
    /** The member's row of the team; null when the number has no named member. */
    teamSlotId: z.uuid().nullable(),
    /** The number on the piste, from 1. */
    position: z.number().int(),
  })
  .nullable()
  .optional();
