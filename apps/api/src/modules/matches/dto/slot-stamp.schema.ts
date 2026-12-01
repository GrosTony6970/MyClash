import { z } from 'zod';

/**
 * Who was on the piste (`SlotStamp`), as a hit, a card and a protest send it. A pad of before sends
 * none. No range on `position`: a number no team has is cleared with its row and logged
 * (`slot-stamps.ts`), never a 400. The pad holds an entry it got a 400 for, and a held hit holds the
 * rest of its bout (ruling 1183).
 */
export const slotStampSchema = z
  .object({
    /** The member's row of the team; null when the number has no named member. */
    teamSlotId: z.uuid().nullable(),
    /** The number on the piste, from 1. */
    position: z.number().int(),
  })
  .strict()
  .nullable()
  .optional();
