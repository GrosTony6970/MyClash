import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { SCORE_CORRECTION_MAX } from '@myclash/types/score-correction';

/** The head referee adds points to one side of a Match, or takes some (ruling 2054). */
export const createScoreCorrectionSchema = z
  .object({
    /** The pad's id of the entry: a resend with it answers the saved row. */
    clientUuid: z.uuid(),
    /** From the pad's one counter that Exchanges and cards share: orders the Match's history. */
    sequence: z.number().int().min(1),
    /** The side the points go to or leave: a Fighter's Registration, or a team (ADR-022). */
    registrationId: z.uuid().optional(),
    teamId: z.uuid().optional(),
    points: z
      .number()
      .int()
      .min(-SCORE_CORRECTION_MAX)
      .max(SCORE_CORRECTION_MAX)
      .refine((points) => points !== 0, 'A score correction of 0 points corrects nothing'),
    occurredAt: z.iso.datetime(),
    /** The pad's time of this send, as on a card. */
    sentAt: z.iso.datetime().optional(),
    /** Match-clock position (active ms); the pad sends null when it has no clock to report. */
    clockTimeMs: z.number().int().min(0).nullable().optional(),
  })
  .strict()
  .refine((d) => (d.registrationId === undefined) !== (d.teamId === undefined), {
    message: 'Send exactly one of registrationId and teamId',
    path: ['teamId'],
  });
export class CreateScoreCorrectionDto extends createZodDto(createScoreCorrectionSchema) {}
