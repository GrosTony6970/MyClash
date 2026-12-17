import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { INITIATIVE_FACES } from '@myclash/types/armoury';

/** One Fighter of a call: a Slot number of a team in one of its bouts (spec call 1). */
const seatRefSchema = z
  .object({
    matchId: z.string().uuid(),
    teamId: z.string().uuid(),
    number: z.number().int().min(1).max(10),
  })
  .strict();
export type SeatRef = z.infer<typeof seatRefSchema>;

const face = z.number().int().min(1).max(INITIATIVE_FACES);

/** `POST tournaments/:id/armoury/calls`: the bouts ticked; `replace` takes them from a live call. */
export const startCallSchema = z
  .object({
    matchIds: z.array(z.string().uuid()).min(1).max(60),
    replace: z.boolean().optional(),
  })
  .strict();
export class StartCallDto extends createZodDto(startCallSchema) {}

/**
 * What one press asks (rulings 1407-1410, 1420, 1423). A weapon press names one Fighter or `'all'`:
 * a press of several named ones could save some seats' rows, then answer 409 for one.
 */
const actionSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('initiative'),
      seats: z.union([z.literal('all'), z.array(seatRefSchema).min(1).max(120)]),
    })
    .strict(),
  z
    .object({
      kind: z.literal('weapon'),
      seats: z.union([z.literal('all'), z.array(seatRefSchema).length(1)]),
    })
    .strict(),
  z.object({ kind: z.literal('typed-initiative'), seat: seatRefSchema, face }).strict(),
  z
    .object({
      kind: z.literal('fix-initiative'),
      seat: seatRefSchema,
      seq: z.number().int().min(1),
      face,
    })
    .strict(),
  z
    .object({
      kind: z.literal('set'),
      seat: seatRefSchema,
      weapon: z.string().trim().min(1).max(60),
    })
    .strict(),
  z
    .object({ kind: z.literal('exchange'), seats: z.tuple([seatRefSchema, seatRefSchema]) })
    .strict(),
]);
export type RollAction = z.infer<typeof actionSchema>;

/** `POST …/calls/:callId/rolls`: the press's id, the step the page saw, and what it asks. */
export const rollSchema = z
  .object({
    clientUuid: z.string().uuid(),
    seen: z.number().int().min(0),
    action: actionSchema,
  })
  .strict();
export class RollDto extends createZodDto(rollSchema) {}
