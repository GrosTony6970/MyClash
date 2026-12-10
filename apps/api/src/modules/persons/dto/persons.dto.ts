import { BadRequestException } from '@nestjs/common';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { GENDER_CATEGORIES } from '@myclash/types/gender';

/**
 * `clubId` and `newClubName` are mutually exclusive; when `newClubName` is
 * provided it must be a non-empty trimmed string. Exported for unit testing.
 */
// Optional fields are `.nullable()` because the add/edit forms send `null`
// (not `undefined`) to mean "no value" — e.g. `email: addForm.email.trim() ||
// null`. Treat null and undefined alike: both mean "field absent". The service
// already coalesces null → DB NULL.
export const createPersonSchema = z
  .object({
    givenName: z.string().trim().min(1).max(100),
    familyName: z.string().trim().min(1).max(100),
    email: z.email().nullable().optional(),
    clubId: z.uuid().nullable().optional(),
    // Auto-create a new club with this name (unverified) and attach the
    // participant. Mutually exclusive with clubId.
    newClubName: z.string().max(200).nullable().optional(),
    hemaRatingsId: z.string().nullable().optional(),
    dateOfBirth: z.string().nullable().optional(),
    genderCategory: z.enum(GENDER_CATEGORIES).nullable().optional(),
    notes: z.string().max(2000).nullable().optional(),
    globalPersonId: z.uuid().nullable().optional(),
    // Confirms a suspected same-name duplicate. Only consulted when the entry
    // carries no email — with one, the email is the identity and a shared name
    // is not a conflict at all. See duplicate-guard.ts.
    allowDuplicateName: z.boolean().optional(),
  })
  .strict()
  // `!= null` treats both null and undefined as "no club name" so picking an
  // existing club (which sends newClubName: null) doesn't trip this.
  .refine((d) => !(d.clubId && d.newClubName != null), {
    message: 'clubId and newClubName are mutually exclusive',
    path: ['newClubName'],
  })
  .refine((d) => d.newClubName == null || d.newClubName.trim().length > 0, {
    message: 'newClubName must be a non-empty trimmed string',
    path: ['newClubName'],
  });
export class CreatePersonDto extends createZodDto(createPersonSchema) {}

/**
 * Joining an Event by oneself (ruling 568). The names are read only when the account has no
 * profile: then both, by the add's own rule. No email field: the row takes the account's address.
 */
export const joinEventSchema = z
  .object({
    givenName: z.string().trim().min(1).max(100).optional(),
    familyName: z.string().trim().min(1).max(100).optional(),
  })
  .strict()
  .refine((d) => (d.givenName === undefined) === (d.familyName === undefined), {
    message: 'givenName and familyName come together',
    path: ['familyName'],
  });
export class JoinEventDto extends createZodDto(joinEventSchema) {}

// givenName / familyName stay non-nullable (the service trims them and the
// form never clears a name); the rest are `.nullable()` so the edit form can
// blank a field by sending null (see createPersonSchema note above).
export const updatePersonSchema = z
  .object({
    givenName: z.string().trim().min(1).max(100).optional(),
    familyName: z.string().trim().min(1).max(100).optional(),
    email: z.email().nullable().optional(),
    clubId: z.uuid().nullable().optional(),
    hemaRatingsId: z.string().nullable().optional(),
    dateOfBirth: z.string().nullable().optional(),
    genderCategory: z.enum(GENDER_CATEGORIES).nullable().optional(),
    notes: z.string().max(2000).nullable().optional(),
  })
  .strict();
export class UpdatePersonDto extends createZodDto(updatePersonSchema) {}

const importDecisionsSchema = z.array(
  z
    .object({
      rowIndex: z.number(),
      action: z.enum(['link', 'create_new']),
      globalPersonId: z.uuid().optional(),
    })
    .strict(),
);

/**
 * The `decisions` field of an import (multipart, so read by hand): a JSON list of decisions, or a
 * 400 (O7). Read as "none" when it was bad, the import silently ignored every link the organiser
 * chose.
 */
export function parseImportDecisions(raw: string): z.infer<typeof importDecisionsSchema> {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new BadRequestException('decisions is not JSON');
  }
  const parsed = importDecisionsSchema.safeParse(json);
  if (!parsed.success) throw new BadRequestException('decisions is not a list of import decisions');
  return parsed.data;
}
