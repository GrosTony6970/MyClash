import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { GENDER_CATEGORIES } from '@myclash/types/gender';
import { MAX_FIGHTER_WEAPONS } from '../fighter-weapon-names';
import { countryCodeSchema } from '../../../common/country-code';
import { presentationTextSchema } from '../../../common/presentation-text';
import { queryText, queryWholeNumber } from '../../../common/query-value';

const createFighterSchema = z
  .object({
    givenName: z.string().trim().min(1).max(100),
    familyName: z.string().trim().min(1).max(100),
    displayName: z.string().trim().min(1).max(200),
    clubId: z.uuid().optional(),
    countryCode: countryCodeSchema.optional(),
    hemaRatingsId: z.string().optional(),
    photoUrl: z.string().optional(),
    bio: z.string().max(2000).optional(),
    dateOfBirth: z.string().optional(),
    genderCategory: z.enum(GENDER_CATEGORIES).optional(),
  })
  .strict();
export class CreateFighterDto extends createZodDto(createFighterSchema) {}

// A fighter's years, "practising since" and a medal's year, run from 2000 to this year (operator,
// 2026-10-14). The profile page holds a copy of this floor, pinned to this line by its test.
export const PROFILE_YEAR_MIN = 2000;

/** The latest calendar year anywhere on Earth (UTC+14): a phone just past New Year is not refused. */
export function latestProfileYear(now: Date = new Date()): number {
  return new Date(now.getTime() + 14 * 3_600_000).getUTCFullYear();
}

const profileYear = z
  .number()
  .int()
  .min(PROFILE_YEAR_MIN)
  .refine((year) => year <= latestProfileYear(), { message: 'year is after this year' });

const updateFighterSchema = z
  .object({
    givenName: z.string().trim().min(1).max(100).optional(),
    familyName: z.string().trim().min(1).max(100).optional(),
    displayName: z.string().trim().min(1).max(200).optional(),
    clubId: z.uuid().optional(),
    countryCode: countryCodeSchema.nullable().optional(),
    hemaRatingsId: z.string().optional(),
    photoUrl: z.string().optional(),
    bio: z.string().max(2000).optional(),
    // The short text of the big screen (ruling 1825): '' or null clears it.
    presentationText: presentationTextSchema.nullable().optional(),
    dateOfBirth: z.string().optional(),
    // Public-profile identity fields. `.nullable().optional()` so the FE can send
    // `null` to clear (see project_zod_null_to_clear); a plain `.optional()` would
    // reject the null. Links are stored as free text (not `.url()`-validated) so a
    // half-typed value isn't rejected mid-edit; the service coerces '' → null.
    alias: z.string().max(100).nullable().optional(),
    websiteUrl: z.string().max(300).nullable().optional(),
    instagramUrl: z.string().max(300).nullable().optional(),
    youtubeUrl: z.string().max(300).nullable().optional(),
    practicingSinceYear: profileYear.nullable().optional(),
    // One of the three values; null clears it, "not said" (slice 7b, Call 53).
    genderCategory: z.enum(GENDER_CATEGORIES).nullable().optional(),
    // Per-field public visibility map ({ fieldKey: boolean }). Unknown keys are
    // dropped server-side; only whitelisted fields are persisted.
    publicVisibility: z.record(z.string(), z.boolean()).optional(),
    // Directory listing and search indexing (0187). Two separate choices, the
    // second nested inside the first — see the refinement below.
    listedInDirectory: z.boolean().optional(),
    searchIndexable: z.boolean().optional(),
  })
  .strict()
  .refine(
    (value) =>
      // Only a payload that would END UP indexed-but-unlisted is rejected.
      // `searchIndexable: true` alone is fine — the row may already be listed,
      // and the CHECK is the backstop for the case where it is not.
      !(value.searchIndexable === true && value.listedInDirectory === false),
    {
      message: 'searchIndexable requires listedInDirectory',
      path: ['searchIndexable'],
    },
  );
export class UpdateFighterDto extends createZodDto(updateFighterSchema) {}

const fighterClubInputSchema = z
  .object({
    clubId: z.uuid().optional(),
    clubName: z.string().max(200).optional(),
  })
  .strict();
export class FighterClubInputDto extends createZodDto(fighterClubInputSchema) {}

const fighterWeaponInputSchema = z
  .object({
    // A catalog id from the list: only platform staff add catalog weapons (ruling 1520).
    weaponId: z.uuid(),
    favorite: z.boolean().optional(),
    // `.nullable()` so the FE can send `null` to clear a previously set level
    // (a plain `.optional()` would reject it — see project_zod_null_to_clear).
    level: z.enum(['just_for_fun', 'beginner', 'intermediate', 'advanced']).nullable().optional(),
    // Free-text style/tradition per weapon (e.g. "KDF", "Italian longsword"); UI
    // offers suggestions via a datalist but any value is allowed.
    style: z.string().max(100).nullable().optional(),
  })
  .strict();
export class FighterWeaponInputDto extends createZodDto(fighterWeaponInputSchema) {}

// A manually imported podium from a tournament not run in the app. `weapon` is
// the controlled catalog name the FE picks; stored as free text alongside the
// tournament-derived weapon strings.
const fighterMedalInputSchema = z
  .object({
    competition: z.string().min(1).max(200),
    year: profileYear,
    rank: z.number().int().min(1).max(3),
    weapon: z.string().min(1).max(100),
  })
  .strict();
export class FighterMedalInputDto extends createZodDto(fighterMedalInputSchema) {}

// Extends UpdateFighterDto's fields plus the global-profile editing payload.
// The nested club/weapon arrays were only shape-checked as arrays under
// class-validator (no @ValidateNested), so the element schemas here stay
// permissive and merely document the shape the service reads.
// `safeExtend`: `extend` throws when it overwrites a key of a refined schema.
const updateMyFighterProfileSchema = updateFighterSchema
  .safeExtend({
    fighterId: z.uuid(),
    // It goes into the address of the HEMA Ratings page we read: digits, or '' to clear it.
    hemaRatingsId: z
      .string()
      .regex(/^\d{0,10}$/, 'hemaRatingsId must be digits, 10 at most')
      .optional(),
    mainClub: fighterClubInputSchema.optional(),
    secondaryClubs: z.array(fighterClubInputSchema).optional(),
    previousClubs: z.array(fighterClubInputSchema).optional(),
    // The directory and Find reads page through every declared weapon.
    weapons: z.array(fighterWeaponInputSchema).max(MAX_FIGHTER_WEAPONS).optional(),
    medals: z.array(fighterMedalInputSchema).optional(),
  })
  .strict();
export class UpdateMyFighterProfileDto extends createZodDto(updateMyFighterProfileSchema) {}

/**
 * Query for GET /fighters — the signed-in people search behind /me/follows and
 * the super-admin merge tool.
 *
 * Query values arrive as strings, so the numbers are coerced before their
 * bounds are checked — same reason as publicOrganizationQuerySchema.
 */
const fighterQuerySchema = z
  .object({
    q: z.string().max(100).optional(),
    club: z.string().optional(),
    limit: z.coerce.number().min(1).max(50).optional(),
    offset: z.coerce.number().min(0).optional(),
  })
  .strict();
export class FighterQueryDto extends createZodDto(fighterQuerySchema) {}

/**
 * Query for GET /fighters/public — the anonymous fighter directory.
 *
 * Separate from fighterQuerySchema on purpose, following the
 * /organizations/public precedent: the authenticated people-search and the
 * anonymous directory answer different questions to different audiences, and
 * sharing a DTO is how one of them quietly acquires the other's surface.
 *
 * `sort` and `dir` are enums rather than free strings. The RPC also CASE-matches
 * them against a whitelist, so this is the outer of two independent gates —
 * neither is load-bearing alone.
 */
const publicFighterQuerySchema = z
  .object({
    q: z.string().trim().max(100).optional(),
    // ISO 3166-1 alpha-2, upper-cased so the RPC's comparison is exact.
    country: z
      .string()
      .trim()
      .length(2)
      .transform((value) => value.toUpperCase())
      .optional(),
    weapon: z.string().trim().max(100).optional(),
    sort: z.enum(['name', 'club', 'country']).optional(),
    dir: z.enum(['asc', 'desc']).optional(),
    // Coerced before bounds are checked: query values arrive as strings.
    limit: z.coerce.number().min(1).max(50).optional(),
    offset: z.coerce.number().min(0).optional(),
    // Sitemap-only: narrow to fighters who also opted into being indexed.
    // `'1'` and `'true'` both read as true; anything else is false, so a
    // hand-edited value can only ever NARROW the result.
    indexable: z
      .enum(['0', '1', 'true', 'false'])
      .transform((value) => value === '1' || value === 'true')
      .optional(),
  })
  .strict();
export class PublicFighterQueryDto extends createZodDto(publicFighterQuerySchema) {}

/** Query for GET /fighters/:slug/career: a year and a weapon narrow the career, as text. */
const fighterCareerQuerySchema = z
  .object({ year: queryWholeNumber.optional(), weapon: queryText(200).optional() })
  .strict();
export class FighterCareerQueryDto extends createZodDto(fighterCareerQuerySchema) {}

const promoteFighterSchema = z.object({ personId: z.uuid() }).strict();
export class PromoteFighterDto extends createZodDto(promoteFighterSchema) {}

const mergeFightersSchema = z
  .object({
    sourceId: z.uuid(),
    targetId: z.uuid(),
    reason: z.string().max(500).optional(),
  })
  .strict();
export class MergeFightersDto extends createZodDto(mergeFightersSchema) {}

const createGlobalPersonSchema = z
  .object({
    givenName: z.string().trim().min(1).max(100),
    familyName: z.string().trim().min(1).max(100),
    displayName: z.string().max(200).optional(),
    clubId: z.uuid().nullish(),
    clubName: z.string().max(200).optional(),
    clubAbbreviation: z.string().max(20).optional(),
    clubCity: z.string().max(100).optional(),
    hemaRatingsId: z.string().max(100).optional(),
    email: z.email().max(254).optional(),
    // ISO YYYY-MM-DD
    dateOfBirth: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'dateOfBirth must be ISO YYYY-MM-DD')
      .optional(),
    isFighter: z.boolean().optional(),
    isReferee: z.boolean().optional(),
    isWorkshopParticipant: z.boolean().optional(),
    isInstructor: z.boolean().optional(),
  })
  .strict();
export class CreateGlobalPersonDto extends createZodDto(createGlobalPersonSchema) {}

const updateGlobalPersonSchema = z
  .object({
    givenName: z.string().trim().min(1).max(100).optional(),
    familyName: z.string().trim().min(1).max(100).optional(),
    displayName: z.string().max(200).optional(),
    clubId: z.uuid().nullish(),
    clubName: z.string().max(200).optional(),
    clubAbbreviation: z.string().max(20).optional(),
    clubCity: z.string().max(100).optional(),
    hemaRatingsId: z.string().max(100).nullish(),
    // @ValidateIf skipped validation when value was null or '' — replicate by
    // accepting null/'' and only enforcing email shape on other strings.
    email: z.union([z.email().max(254), z.literal(''), z.null()]).optional(),
    // Likewise skipped for null/'' — accept those, else require ISO YYYY-MM-DD.
    dateOfBirth: z
      .union([
        z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'dateOfBirth must be ISO YYYY-MM-DD'),
        z.literal(''),
        z.null(),
      ])
      .optional(),
    isFighter: z.boolean().optional(),
    isReferee: z.boolean().optional(),
    isWorkshopParticipant: z.boolean().optional(),
    isInstructor: z.boolean().optional(),
  })
  .strict();
export class UpdateGlobalPersonDto extends createZodDto(updateGlobalPersonSchema) {}

const globalPersonQuerySchema = z
  .object({
    q: z.string().max(100).optional(),
    roles: z.array(z.enum(['fighter', 'referee', 'workshop_participant', 'instructor'])).optional(),
  })
  .strict();
export class GlobalPersonQueryDto extends createZodDto(globalPersonQuerySchema) {}

const linkEnrollmentSchema = z.object({ enrollmentId: z.uuid() }).strict();
export class LinkEnrollmentDto extends createZodDto(linkEnrollmentSchema) {}

const importDecisionSchema = z
  .object({
    index: z.number().int().min(0),
    action: z.enum(['skip', 'create_new', 'overwrite']),
    targetGlobalPersonId: z.uuid().optional(),
    givenName: z.string(),
    familyName: z.string(),
    displayName: z.string().optional(),
    hemaRatingsId: z.string().optional(),
    email: z.string().optional(),
    // ISO YYYY-MM-DD
    dateOfBirth: z.string().optional(),
    clubLabel: z.string().optional(),
    clubAbbreviation: z.string().optional(),
    clubCity: z.string().optional(),
    genderCategory: z.enum(GENDER_CATEGORIES).optional(),
    // Pipe-separated weapons, first = favorite, optional level:
    // "Longsword:intermediate|Rapier". Set only on freshly created profiles.
    weapons: z.string().optional(),
    isFighter: z.boolean(),
    isReferee: z.boolean(),
    isWorkshopParticipant: z.boolean(),
    // Optional (unlike its siblings): the CSV import flow does not yet carry an
    // is_instructor column, so decisions without it stay valid and default false.
    isInstructor: z.boolean().optional(),
  })
  .strict();
export class ImportDecisionDto extends createZodDto(importDecisionSchema) {}

const importCommitSchema = z
  .object({
    decisions: z.array(importDecisionSchema),
  })
  .strict();
export class ImportCommitDto extends createZodDto(importCommitSchema) {}
