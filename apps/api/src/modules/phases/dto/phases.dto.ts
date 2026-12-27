import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { doubleElimPodiumFields, refineDoubleElimPodium } from './double-elim-podium';
import { SEEDING_STRATEGIES } from './reseed-bracket.dto';
import { POOL_SIZES } from '@myclash/types/tournament-format';

export const generatePoolsSchema = z
  .object({
    /**
     * Explicit number of pools. Mutually exclusive with targetSize.
     * If neither provided, defaults to targetSize=8.
     */
    // 500 as in a later pool round: with nobody entered yet, nothing else limits it.
    poolCount: z.number().int().min(1).max(500).optional(),
    /**
     * Target fighters per pool (e.g. 8 → ceil(fighters/8) pools).
     * Mutually exclusive with poolCount. 3 to 12, the Format tab's range (ruling 68).
     */
    targetSize: z.number().int().min(POOL_SIZES.min).max(POOL_SIZES.max).optional(),
    /** Enforce school (club) separation across pools (default: true) */
    enforceSchoolSeparation: z.boolean().optional(),
    /** Enforce skill balance across pools (default: true) */
    enforceSkillBalance: z.boolean().optional(),
    /**
     * PRNG seed. Individual Tournament: the local search's (default: 42). Team Tournament with a
     * random draw: the draw's seed; absent, the server draws one, and the phase stores it.
     */
    seed: z.number().int().optional(),
    /**
     * How a team Tournament's teams are spread over the Pools (rulings 971, 1109): by seed (snake),
     * by the team's rating (snake, the unrated last), or by random draw. Required for a team
     * Tournament, refused for an individual one (the service judges it against the Tournament's
     * kind).
     */
    teamSpread: z.enum(['seed', 'rating', 'random']).optional(),
    /** Lice ID to assign matches to (optional — assigns all to one Lice if provided) */
    liceId: z.uuid().optional(),
    // No referee setting here: the referee rules are set in one place, the Event's referee
    // panel (ruling 142). A body naming one is refused (strict).
    /**
     * Accept the permanent loss of already-scored bouts when regenerating with
     * `?force=true`: HOW MANY the caller's confirm named (ruling 288). Without
     * it, or when the phase holds more, a scored phase refuses with a 409 naming
     * the count; else the caller must be an org OWNER or the request is a 403.
     *
     * Must be declared here: this schema is `.strict()`, so an undeclared field
     * makes the global forbidNonWhitelisted pipe 400 the whole POST.
     */
    discardScoredResults: z.number().int().min(1).optional(),
  })
  .strict();
export class GeneratePoolsDto extends createZodDto(generatePoolsSchema) {}

/**
 * A seat for one entrant: a Registration in an individual Tournament's Pool, a team in a team
 * Tournament's. Exactly one; the service matches it to the Tournament's kind.
 */
const addPoolMemberSchema = z
  .object({
    registrationId: z.uuid().optional(),
    teamId: z.uuid().optional(),
  })
  .strict()
  .refine((d) => (d.registrationId === undefined) !== (d.teamId === undefined), {
    message: 'Provide exactly one of registrationId or teamId',
  });
export class AddPoolMemberDto extends createZodDto(addPoolMemberSchema) {}

export const generateBracketSchema = z
  .object({
    /**
     * Bracket format. `single_elim` (default) generates a single-elimination
     * tree; `double_elim` adds a losers bracket plus optional grand-final
     * reset. The phases.service consumes this to pick the right scheduler.
     */
    phaseType: z.enum(['single_elim', 'double_elim']).optional(),
    /**
     * Double-elim only: if true and the lower-bracket finalist beats the
     * upper-bracket finalist in the grand final, run a "reset" match to
     * decide the title. Ignored when phaseType is single_elim.
     */
    grandFinalReset: z.boolean().optional(),
    /**
     * Number of fighters to qualify from the pool phase (top N by standings).
     * Defaults to the entrants still in (active Registrations, or the teams still in).
     */
    qualifyCount: z.number().int().min(2).optional(),
    /**
     * Explicit bracket size (must be power of 2, ≥ qualifyCount, and ≤ 128).
     */
    bracketSize: z.number().int().min(2).max(128).optional(),
    /** Phase ID of the pool phase to read standings from */
    poolPhaseId: z.uuid().optional(),
    /**
     * Seeding strategy stamped onto the phase config. generateBracket only
     * builds the bracket STRUCTURE — the strategy is consumed later by
     * populateBracket (and by an explicit reseed), which is where the R1 rank
     * order is actually resolved. See r1-ranking.ts.
     */
    seedingStrategy: z.enum(SEEDING_STRATEGIES).optional(),
    /** As on `GeneratePoolsDto`: how many fought bouts go with `?force=true` (rulings 285, 288). */
    discardScoredResults: z.number().int().min(1).optional(),
    ...doubleElimPodiumFields,
  })
  .strict()
  .superRefine(refineDoubleElimPodium);
export class GenerateBracketDto extends createZodDto(generateBracketSchema) {}

/**
 * The slot override (call 4 of slice 1c-1). Each side is named by at most one field: a
 * Registration on an individual Tournament, a team on a team Tournament. A side left out is
 * unchanged; `null` clears both columns of the side.
 */
const SLOT_SIDE_FIELDS = [
  ['registrationAId', 'teamAId'],
  ['registrationBId', 'teamBId'],
] as const;

const updateBracketSlotSchema = z
  .object({
    registrationAId: z.uuid().nullish(),
    teamAId: z.uuid().nullish(),
    registrationBId: z.uuid().nullish(),
    teamBId: z.uuid().nullish(),
  })
  .strict()
  .superRefine((body, ctx) => {
    for (const [registration, team] of SLOT_SIDE_FIELDS) {
      if (body[registration] !== undefined && body[team] !== undefined) {
        ctx.addIssue({
          code: 'custom',
          path: [team],
          message: `A side is named by ${registration} or by ${team}, not both`,
        });
      }
    }
  });
export class UpdateBracketSlotDto extends createZodDto(updateBracketSlotSchema) {}

// ── Pool bodies (old-code review B2: these took inline types, so nothing validated them) ──

/** No length limit existed anywhere; 100 is far above any Pool name in use ("Pool A"). */
export class RenamePoolDto extends createZodDto(
  z.object({ name: z.string().trim().min(1).max(100) }).strict(),
) {}

/** Absent or null: the Pool's bouts leave their piste. */
export class SetPoolLiceDto extends createZodDto(
  z.object({ liceId: z.uuid().nullish() }).strict(),
) {}

export class ReschedulePoolDto extends createZodDto(
  z.object({ liceId: z.uuid().nullable(), startAtIso: z.iso.datetime({ offset: true }) }).strict(),
) {}
