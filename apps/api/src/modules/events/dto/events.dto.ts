import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import {
  AuthoredTargetsSchema,
  ForfeitRulesPatchSchema,
  MAX_AUTHORED_TARGET_VALUE,
} from '@myclash/rulesets';
import { EVERY_BOUNDS } from '@myclash/rulesets/team-swap-bounds';
import { canonicalZone } from '@myclash/time';
import {
  EVENT_KINDS,
  EVENT_SLUG_MAX,
  isCalendarDay,
  PHOTO_MODES,
  SLUG_PATTERN,
} from '@myclash/types';
import { PRESENTATION_FROM } from '@myclash/types/presentation';
import { SEAT_WEAPONS_MAX } from '@myclash/types/seat-weapons';
import { ARMOURY_COUNT_MAX, ARMOURY_NAME_MAX, ARMOURY_TYPES_MAX } from '@myclash/types/armoury';
import { teamRulesSchema } from '../../teams/composition/team-rules.schema';
import { tournamentFormatSchema } from '../tournament-format';
import { settingsAuditSchema } from './rules-audit.schema';
import { tournamentScoringConfigSchema } from './scoring-config.schema';
import { countryCodeSchema } from '../../../common/country-code';

/**
 * A day of an Event (DATE since 0223): `format: date` for the OpenAPI client, and a day Postgres
 * takes (`isCalendarDay`: no 2027-02-30, no year 0000). The order of two days is the service's.
 */
const calendarDay = z.iso.date().refine(isCalendarDay, 'Not a calendar day');

/**
 * An Event's zone: an IANA name, stored in its one spelling (`canonicalZone`: `europe/paris` →
 * `Europe/Paris`), so a picker never shows one zone twice. Every clock of the Event is read in it
 * (ruling 411 row C); "Paris time" used to be stored as given.
 */
const eventTimezone = z
  .string()
  .max(64)
  .transform((zone, ctx) => {
    const canonical = canonicalZone(zone);
    if (canonical !== null) return canonical;
    ctx.addIssue({ code: 'custom', message: 'Not an IANA time zone' });
    return z.NEVER;
  });

/**
 * A ruleset code a door may name. A club's code is generated, `custom_` + a slug of up to 60 + `-`
 * + the base-36 time (custom-rulesets.service.ts): up to 76 characters, so the bound is above it.
 */
export const rulesetCodeSchema = z.string().max(100);

export const createEventSchema = z
  .object({
    name: z.string().min(2).max(200),
    slug: z
      .string()
      .min(2)
      .max(EVENT_SLUG_MAX)
      .regex(SLUG_PATTERN, 'Slug must be lowercase letters, digits, and hyphens'),
    startDate: calendarDay,
    endDate: calendarDay,
    city: z.string().max(500).nullable().optional(),
    country: countryCodeSchema.nullable().optional(),
    // None: the Event is on DEFAULT_EVENT_TIMEZONE (Paris).
    timezone: eventTimezone.optional(),
    // Nullish: the FE edit form sends `publicLandingMd: value || null`, so a
    // bare `.optional()` 400'd the whole payload for empty descriptions.
    publicLandingMd: z.string().nullish(),
    // What the event is (migration 0162). Defaults to 'standard'.
    //   standard — public, results are rated, protected from hard delete
    //   test     — dry run: hidden everywhere, unrated, disposable
    //   club     — internal club activity: public and visible in /me, but
    //              unrated (no rankings, career stats or HEMA Ratings) and
    //              still disposable
    eventKind: z.enum(EVENT_KINDS).optional(),
  })
  .strict();
export class CreateEventDto extends createZodDto(createEventSchema) {}

export const updateEventSchema = z
  .object({
    name: z.string().min(2).max(200).optional(),
    slug: z
      .string()
      .min(2)
      .max(EVENT_SLUG_MAX)
      .regex(SLUG_PATTERN, 'Slug must be lowercase letters, digits, and hyphens')
      .optional(),
    city: z.string().max(500).nullable().optional(),
    country: countryCodeSchema.nullable().optional(),
    startDate: calendarDay.optional(),
    endDate: calendarDay.optional(),
    timezone: eventTimezone.optional(),
    // Nullish: null clears the landing description (FE sends `value || null`).
    publicLandingMd: z.string().nullish(),
    status: z.enum(['draft', 'published', 'running', 'completed', 'archived']).optional(),
    // Public URL of the event logo (set by the upload endpoint).
    logoUrl: z.string().max(500).nullish(),
    // AI spend cap in EUR for this event (null = no cap)
    aiSpendCapEur: z.number().min(0).nullish(),
    // Change the event kind (see CreateEventDto). Flipping between a rated and
    // an unrated kind recomputes any league this event feeds.
    eventKind: z.enum(EVENT_KINDS).optional(),
    // Event photos: off (default), live, or approve first.
    photoMode: z.enum(PHOTO_MODES).optional(),
    // People with an account may put themselves on the list from a Workshop page (ruling 516).
    workshopSelfJoin: z.boolean().optional(),
  })
  .strict();
export class UpdateEventDto extends createZodDto(updateEventSchema) {}

const upsertEventThemeSchema = z
  .object({
    // logoUrl + heroImageUrl are the only per-event identity affordances
    // that remain. Per-event color overrides + font pickers + custom CSS
    // were retired in migration 0086 — the unified MyClash design is now
    // governed by DESIGN.md / packages/ui/src/theme.css across both apps.
    logoUrl: z.string().nullish(),
    heroImageUrl: z.string().nullish(),
  })
  .strict();
export class UpsertEventThemeDto extends createZodDto(upsertEventThemeSchema) {}

const eventQuerySchema = z
  .object({
    status: z.string().optional(),
    organizationId: z.uuid().optional(),
    /**
     * Hard cap on rows returned. Defaults to 100 (also the max). Spectators
     * poll this endpoint every ~30 s; without a cap the per-poll payload
     * grew linearly with deploy size. Query values arrive as strings, so
     * coerce before validating the numeric bounds.
     */
    limit: z.coerce.number().min(1).max(100).optional(),
    /**
     * Pagination cursor — an ISO date string. The next page returns events
     * whose start_date is strictly less than the cursor. Pair with the
     * default `order by start_date desc` so the cursor walks backward in
     * time deterministically.
     */
    cursor: calendarDay.optional(),
    /**
     * Free text over the event name, city, country and the ORGANISER's name.
     * The organiser term can't ride in the same PostgREST `.or()` as the event
     * columns (there is no cross-table OR), so the service resolves it to a
     * bounded id list first — see listEvents.
     */
    q: z.string().trim().max(100).optional(),
    /** ISO 3166-1 alpha-2. events.country stores the code, not the name. */
    country: z.string().trim().length(2).optional(),
    /**
     * weapon_catalog SLUG (what GET /weapons returns). There is no
     * events.weapon — weapon lives on tournaments, so this filters through an
     * inner embed. An unknown slug yields an empty list rather than a 400:
     * these are bookmarked, shared public URLs, and a retired weapon should
     * degrade to "no results", not an error page.
     */
    weapon: z.string().trim().max(100).optional(),
    /**
     * Inclusive window start, YYYY-MM-DD. Matches events that OVERLAP it. A calendar day: the
     * columns are DATE (0223), so 2026-02-30 would fail the read instead of matching nothing.
     */
    from: calendarDay.optional(),
    /** Inclusive window end, YYYY-MM-DD. */
    to: calendarDay.optional(),
  })
  .strict();
export class EventQueryDto extends createZodDto(eventQuerySchema) {}

const eventClubQuerySchema = z
  .object({
    scope: z.enum(['all', 'event']).optional(),
    q: z.string().max(100).optional(),
  })
  .strict();
export class EventClubQueryDto extends createZodDto(eventClubQuerySchema) {}

const submitEventClubRequestSchema = z
  .object({
    name: z.string().min(2).max(100),
    abbreviation: z.string().max(20).optional(),
    city: z.string().max(100).optional(),
    countryCode: z.string().max(100).optional(),
    website: z.string().max(255).optional(),
    logoUrl: z.string().optional(),
  })
  .strict();
export class SubmitEventClubRequestDto extends createZodDto(submitEventClubRequestSchema) {}

/**
 * @deprecated Superseded by `targets`. Kept so the settings tab and wizard keep
 * saving while they migrate to the named-target editor.
 *
 * Bounds now match what the engine and the scoring pad can actually accept.
 * They previously read `min(0).max(20)` on a plain `z.number()`, which let
 * three organizer spinners send values the save then rejected:
 *   - 0 passed here and failed `TFv1ConfigSchema`'s `.positive()`, surfacing as
 *     a raw Zod message on a field whose own input allowed 0;
 *   - anything above 10 passed here and produced a scoring button that 400s
 *     the exchange POST, which the offline queue drops as terminal.
 */
const targetValuesSchema = z
  .object({
    deepTarget: z.number().int().min(1).max(MAX_AUTHORED_TARGET_VALUE).optional(),
    shallowTarget: z.number().int().min(1).max(MAX_AUTHORED_TARGET_VALUE).optional(),
  })
  .strict();

/**
 * One phase's time limit, where ZERO MEANS NO LIMIT — the same trap as
 * {@link targetValuesSchema} above, one field over.
 *
 * Both organiser surfaces promise "0 = no limit" and nothing could keep the
 * promise: the engine's schema is `.positive().nullable()`, a NumberField cannot
 * produce a null, and this one admitted the 0 that `validateTournamentRulesetConfig`
 * then rejected with "Too small: expected number to be >0".
 *
 * HERE rather than in the two onChange handlers, because this is the boundary
 * that promised a value the engine refuses, and it is also where a hand-sent
 * PATCH arrives. Both surfaces render `?? 0`, so a stored null round-trips back
 * to a visible 0 untouched, and `deepMergeJson` writes a null through rather
 * than skipping it — so this CLEARS a stored 90 rather than merging away.
 */
const zeroIsNoLimit = (max: number) =>
  z
    .number()
    .min(0)
    .max(max)
    .nullish()
    .transform((limit) => (limit === 0 ? null : limit));
const timeLimitSecondsOrNull = zeroIsNoLimit(3600);

const timeLimitsSecondsSchema = z
  .object({
    pool: timeLimitSecondsOrNull,
    bracket: timeLimitSecondsOrNull,
    finals: timeLimitSecondsOrNull,
  })
  .strict();

// Per-phase best-of-N rounds. Odd integers (1 = single round); mirrors the
// rulesets BestOfConfigSchema so the wizard PATCH round-trips into
// ruleset_config.matchFormat.bestOf.
const bestOfValue = z
  .number()
  .int()
  .min(1)
  .max(15)
  .refine((n) => n % 2 === 1, 'bestOf must be an odd number');
const bestOfSchema = z
  .object({
    pool: bestOfValue.optional(),
    bracket: bestOfValue.optional(),
    finals: bestOfValue.optional(),
  })
  .strict();

/** Venues a round is fought over, per phase: mirrors the rulesets `VenuesPerRoundConfigSchema`. */
const venueCount = z.number().int().min(1).max(50);
const venuesPerRoundSchema = z
  .object({
    pool: venueCount.optional(),
    swiss: venueCount.optional(),
    bracket: venueCount.optional(),
    finals: venueCount.optional(),
  })
  .strict();

/**
 * What a LEVEL bout is worth, per phase — an ordered chain of remedies the
 * referee works down until someone leads. Mirrors the rulesets
 * `LevelAtTimeConfigSchema` so the editor's PATCH round-trips into
 * `ruleset_config.matchFormat.levelAtTime`.
 *
 * The refinement is repeated here rather than left to the engine so the 400
 * arrives from the organiser's own request with a message about their own
 * chain: a chain ending in extra time describes a bout that can come back level
 * for ever and can therefore never be finished.
 */
const levelStepSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('draw') }).strict(),
  z.object({ kind: z.literal('sudden_death') }).strict(),
  z.object({ kind: z.literal('extra_time'), seconds: z.number().int().min(1).max(3600) }).strict(),
]);
const levelChainSchema = z
  .array(levelStepSchema)
  .min(1)
  .refine((steps) => steps[steps.length - 1]?.kind !== 'extra_time', {
    message: 'the last step must be draw or sudden_death — extra time can end level again',
  });
const levelAtTimeSchema = z
  .object({
    pool: levelChainSchema.optional(),
    bracket: levelChainSchema.optional(),
    finals: levelChainSchema.optional(),
  })
  .strict();

/** The widest `every` of any count: the hull of the engine's own bounds. */
const EVERY_BOUND_LIST = Object.values(EVERY_BOUNDS);
const EVERY_MIN = Math.min(...EVERY_BOUND_LIST.map((bound) => bound.min));
const EVERY_MAX = Math.max(...EVERY_BOUND_LIST.map((bound) => bound.max));

/**
 * A swap rule, partial: a PATCH sends the leaves that changed (`{ every: 60 }`), null removes it.
 * The pair, each count's bound and `swapRuleRefusal` are judged after the merge (`mergedSettings`).
 */
const teamSwapSchema = z
  .object({
    count: z.enum(['exchanges', 'points', 'seconds']).optional(),
    every: z.number().int().min(EVERY_MIN).max(EVERY_MAX).optional(),
    who: z.enum(['together', 'alternating', 'own']).optional(),
  })
  .strict();

/**
 * A team Tournament's series of duels, partial (slice 6, B11b; correction 21): a PATCH sends the
 * phase that changed, null removes it. The merge completes it; the engine's `TeamDuelsSchema`
 * demands all three phases, and `assertDuelsPlayable` judges the merged format.
 */
const duelsPhaseSchema = z
  .object({ count: z.number().int().min(1).max(10).optional(), fightAll: z.boolean().optional() })
  .strict();
const teamDuelsPatchSchema = z
  .object({
    pool: duelsPhaseSchema.optional(),
    bracket: duelsPhaseSchema.optional(),
    finals: duelsPhaseSchema.optional(),
  })
  .strict();

/**
 * Match-format payload sent by the tournament creation wizard's last step
 * and the per-tournament settings page. Persisted under
 * `tournaments.ruleset_config.matchFormat`. Field bounds mirror the
 * input clamps in `MatchRulesFields.tsx`.
 */
const matchFormatSchema = z
  .object({
    pointCap: z.number().min(1).max(100).optional(),
    timerMode: z.enum(['countdown', 'countup']).optional(),
    timeLimitsSeconds: timeLimitsSecondsSchema.optional(),
    softClockLimitSeconds: z.number().min(0).max(600).optional(),
    maxDoubleHits: zeroIsNoLimit(20),
    // The schema is `.strict()`, so a key the organiser surface sends and this
    // does not list 400s the whole PATCH. The ceiling has been configurable for
    // a long time; what it DOES only became a choice with the three outcomes.
    maxDoubleHitOutcome: z
      .enum(['double_loss_zero_scores', 'draw_zero_scores', 'result_stands'])
      .optional(),
    scoringDirection: z.enum(['normal', 'reverse_zero_loses']).optional(),
    bestOf: bestOfSchema.optional(),
    levelAtTime: levelAtTimeSchema.optional(),
    // `.strict()` again: these three 400 a whole PATCH when the surface sends them unlisted.
    scoringUnit: z.enum(['points', 'venues']).optional(),
    venuesPerRound: venuesPerRoundSchema.optional(),
    stopWhenDecided: z.boolean().optional(),
    teamSwap: teamSwapSchema.nullable().optional(),
    teamDuels: teamDuelsPatchSchema.nullable().optional(),
  })
  .strict();

/**
 * `.strict()`, so every key an organizer surface sends must be listed here or
 * the whole PATCH 400s. No forfeit rule is one: the penalty ruleset owns them
 * (operator rulings 63 and 68, 2026-10-20).
 */
const tournamentRulesetConfigSchema = z
  .object({
    // `.int()`: the engine has always required one. min(0) rather than min(1)
    // because a win bonus of zero is a real rule, and this spinner offers it.
    winBonus: z.number().int().min(0).max(20).optional(),
    // Named targets, any count. Supersedes targetValues; both are accepted
    // while the editors migrate, and the engine derives one from the other.
    targets: AuthoredTargetsSchema.optional(),
    targetValues: targetValuesSchema.optional(),
    matchFormat: matchFormatSchema.optional(),
    // Rank the Pools per bout fought (Pools of different sizes); a ruleset may not offer it.
    comparePerBout: z.boolean().optional(),
  })
  .strict();

const tournamentLockConfigSchema = z
  .object({
    autoLockEnabled: z.boolean().optional(),
    autoLockDelayMinutes: z.number().min(0).max(1440).optional(),
    autoLockCompletedPools: z.boolean().optional(),
    autoLockCompletedBrackets: z.boolean().optional(),
  })
  .strict();

/** `tournaments.entrant_kind` and `team_default_size` (0281: 1 to 10, null for none). */
const entrantKindSchema = z.enum(['individual', 'team']);
const teamDefaultSizeSchema = z.number().int().min(1).max(10).nullish();

/**
 * The largest cap a Tournament may have. Suggest sizes its estimate from the cap (S4, ruling 74): a cap
 * typed as a billion built a billion-Fighter estimate and stalled the API for every Event.
 */
export const MAX_TOURNAMENT_CAP = 1000;

export const createTournamentSchema = z
  .object({
    name: z.string().min(2).max(200),
    slug: z
      .string()
      .min(2)
      .max(100)
      .regex(SLUG_PATTERN, 'Slug must be lowercase letters, digits, and hyphens'),
    // Nullish (not just optional) so the FE can send null to mean "no weapon",
    // matching the settings/resume clear path and the sibling clearable fields.
    weapon: z.string().nullish(),
    rulesetCode: z.string().optional(),
    rulesetVersion: z.string().optional(),
    rulesetConfig: tournamentRulesetConfigSchema.optional(),
    lockConfig: tournamentLockConfigSchema.optional(),
    scoringConfig: tournamentScoringConfigSchema.optional(),
    penaltyRulesetId: z.uuid().optional(),
    /** The organiser's changes of the penalty ruleset's forfeit rules (ruling 65). */
    forfeitRules: ForfeitRulesPatchSchema.optional(),
    /**
     * The format, whole (S3, `tournament-format.ts`); none stores none, read as "Pools, then single
     * elimination". A team runs its three cards (`tournament-kind.ts`).
     */
    format: tournamentFormatSchema.optional(),
    // Tournament identity color token (e.g. "red", "amber"). Rendered as a
    // small bubble next to the tournament name across the admin UI.
    color: z.string().max(32).optional(),
    /**
     * Capacity caps — surfaced on the create wizard's first step. Null (or omitted) = no cap, matching the
     * settings page semantics on UpdateTournamentDto.
     */
    maxParticipants: z.number().int().min(1).max(MAX_TOURNAMENT_CAP).nullish(),
    maxWaitlist: z.number().min(0).nullish(),
    /** Individual Fighters or teams; individual when omitted (`tournament-kind.ts`). */
    entrantKind: entrantKindSchema.optional(),
    teamDefaultSize: teamDefaultSizeSchema,
    /**
     * A team Tournament's blind line-up, off when omitted; `true` is refused on an individual one
     * (`tournament-kind.ts`).
     */
    blindLineUp: z.boolean().optional(),
    /**
     * The creation wizard's first step, done by this create. Only the wizard sends it: a Tournament
     * made any other way (a script, the assistant, MCP) records no step, so the list offers no
     * "Resume setup" for a setup nobody started.
     */
    wizardStep: z.literal(1).optional(),
    /**
     * Another Tournament of the same club, whose format, rules, caps, team settings and referee places
     * the new one takes (`start-from.ts`, ruling 1886). What this body sends over them wins; the
     * ruleset, the card rules and the format may not be sent beside it.
     */
    startFrom: z.uuid().optional(),
  })
  .strict();
export class CreateTournamentDto extends createZodDto(createTournamentSchema) {}

export const updateTournamentSchema = z
  .object({
    name: z.string().min(2).max(200).optional(),
    // Nullish so selecting "None" clears the weapon (send null); the service's
    // `if (dto.weapon !== undefined)` block maps an empty/null value to null.
    weapon: z.string().nullish(),
    status: z.enum(['draft', 'published', 'running', 'completed', 'archived']).optional(),
    // Tournament scoring configuration (afterblow mode + button config)
    scoringConfig: tournamentScoringConfigSchema.optional(),
    // Tournament ruleset configuration, including shared match format settings
    rulesetConfig: tournamentRulesetConfigSchema.optional(),
    // Tournament match lock and auto-lock configuration
    lockConfig: tournamentLockConfigSchema.optional(),
    penaltyRulesetId: z.uuid().nullish(),
    /** The changes of the forfeit rules: a leaf sent as null is a Reset (ruling 65). */
    forfeitRules: ForfeitRulesPatchSchema.optional(),
    // Public URL of the tournament logo. Pass null to clear.
    logoUrl: z.string().max(2048).nullish(),
    rulesetCode: rulesetCodeSchema.optional(),
    /**
     * Highest creation-wizard step completed. Recorded rather than inferred:
     * every JSONB blob the old heuristic read is written by the server itself
     * (ruleset_config at create, the full scoring config on any PATCH), so
     * progress could not be derived from content. Monotonic server-side. Three steps since 0310:
     * Tournament, Format, Match rules.
     */
    wizardStep: z.number().int().min(1).max(3).optional(),
    rulesetVersion: z.string().max(20).optional(),
    // Tournament identity color token (e.g. "red", "amber"). Pass null to clear.
    color: z.string().max(32).nullish(),
    /**
     * Slice 4 of the capacity overhaul: max number of registered + checked-in
     * fighters. Null = no cap (current behaviour). When set, the registrations
     * create endpoint returns 409 reason='tournament_full' once the count
     * meets this value.
     */
    maxParticipants: z.number().int().min(1).max(MAX_TOURNAMENT_CAP).nullish(),
    // Slice 4: max waitlist size. Null = no cap.
    maxWaitlist: z.number().min(0).nullish(),
    /**
     * Which bouts the table can present on the big screen (ruling 1823): none, the final and the
     * bronze bout, from the semi-finals, or from the quarter-finals. Display only: it can change during
     * the Event, and touches no bout's rules. A change ends the presentations of the Tournament.
     */
    presentationFrom: z.enum(PRESENTATION_FROM).optional(),
    /** A change of kind: refused 409 once the Tournament holds an entrant (`tournament-kind.ts`). */
    entrantKind: entrantKindSchema.optional(),
    /**
     * The format, whole (`tournament-format.ts`): its start, pool rounds, cuts, ranking card,
     * ending and sizes. Refused on a team Tournament unless a team runs it (`tournament-kind.ts`).
     */
    format: tournamentFormatSchema.optional(),
    teamDefaultSize: teamDefaultSizeSchema,
    /**
     * A team Tournament's blind line-up; `true` is refused on an individual one, and a switch to
     * individual turns it off (`tournament-kind.ts`).
     */
    blindLineUp: z.boolean().optional(),
    /**
     * A team Tournament's team rules, the whole list (`[]`: no rule). A non-empty list is refused
     * on an individual one, and a switch to individual empties it (`tournament-kind.ts`); the
     * default size and the weapon must fit it (`rules-fit.ts`). A plain save: no audit (Call 14).
     */
    teamRules: teamRulesSchema.optional(),
    /**
     * A team Tournament's weapon per number: a label per number, null for none. The API checks
     * each name against the weapon list (`seat-weapons.ts`); refused with a label on an individual
     * Tournament, emptied on a switch to individual (`tournament-kind.ts`).
     */
    seatWeapons: z
      .array(z.string().trim().min(1).max(100).nullable())
      .max(SEAT_WEAPONS_MAX)
      .optional(),
    /**
     * A team Tournament's Armoury: the weapons its Fighters roll for, each with a count; null
     * switches it off. The API refuses a name twice and respells the weapon list's names
     * (`armoury-stock.ts`); refused on an individual Tournament, emptied on a switch to individual
     * (`tournament-kind.ts`), and refused beside a weapon per seat.
     */
    armoury: z
      .array(
        z
          .object({
            name: z.string().trim().min(1).max(ARMOURY_NAME_MAX),
            count: z.number().int().min(1).max(ARMOURY_COUNT_MAX),
          })
          .strict(),
      )
      .min(1)
      .max(ARMOURY_TYPES_MAX)
      .nullable()
      .optional(),
    /** The audited form of a rules save: sent again by the dialog the lock opened. */
    audit: settingsAuditSchema.optional(),
  })
  .strict();
export class UpdateTournamentDto extends createZodDto(updateTournamentSchema) {}
