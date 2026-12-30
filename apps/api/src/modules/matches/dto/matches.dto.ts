import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { ForfeitReasonSchema, isOverrideReason } from '@myclash/rulesets';
import { isWinnerDecision } from '../winner-decision';
import { hitTargetSchema } from './hit-target.schema';
import { slotStampSchema } from './slot-stamp.schema';

const createMatchSchema = z
  .object({
    phaseId: z.uuid(),
    poolId: z.uuid().optional(),
    liceId: z.uuid().optional(),
    redRegistrationId: z.uuid(),
    blueRegistrationId: z.uuid(),
    scheduledAt: z.iso.datetime().optional(),
    matchNumberLabel: z.string().optional(),
  })
  .strict();
export class CreateMatchDto extends createZodDto(createMatchSchema) {}

const updateMatchStatusSchema = z
  .object({
    /**
     * No 'voided'. `voidMatch` was literally `updateStatus({status:'voided'})`,
     * so this route was a second door to the same destructive place — gated at
     * scorekeeper, while `POST /matches/:id/void` is gated at organizer. An
     * assigned pad staff token could walk through it, and after the
     * un-completion owner landed that door led to discarding later bouts.
     * One door, one gate: void goes through its own route.
     *
     * No 'scheduled' (ruling 281). This route writes the status alone: the
     * hits, the score and `started_at` stay, so the bout read unplayed with all
     * it was fought for, and the doors that delete a phase took it without
     * asking the owner. A bout goes back to unplayed by a reset only.
     *
     * No 'running' or 'paused' (S9). This route set them with no clock row and
     * no count: the TV read 0 – 0 on a bout in play, and `started_at` moved on
     * at every call. A bout is put in play by the clock (Start, Reopen).
     */
    status: z.enum(['completed']),
    /**
     * The winner's side key (`sideKey`): a Fighter's Registration id, or a team's id (call 8).
     * Required (ruling 1010): a bout marked completed by hand names its winner, and the service
     * checks it is one of the bout's two sides (400 `winner_not_in_bout`). A draw comes from the
     * clock.
     */
    winnerSideId: z.uuid(),
  })
  .strict();
export class UpdateMatchStatusDto extends createZodDto(updateMatchStatusSchema) {}

export const createExchangeSchema = z
  .object({
    /**
     * Client-generated UUID for idempotency.
     * The server will upsert on this UUID — inserting the same exchange twice
     * is a no-op. This is what makes offline-first sync safe.
     */
    clientUuid: z.uuid(),
    sequence: z.number().int().min(1),
    type: z.enum(['clean', 'afterblow', 'double', 'no_exchange']),
    occurredAt: z.iso.datetime(),
    /**
     * The pad's time of this send. The server reads only `sentAt - occurredAt`,
     * the age of the hit: if the hit decides the bout, the clock is stopped
     * that long ago, not at the time a queue arrives (`scoredAtServer`). A pad
     * of before sends none.
     */
    sentAt: z.iso.datetime().optional(),
    /**
     * Match-clock position (accumulated active ms) when the exchange was
     * recorded. Persisted to exchanges.clock_time_ms so the timeline can
     * show match-clock time rather than wall-clock. Sent by the scoring
     * pad on every exchange — the field MUST be whitelisted here or the
     * global forbidNonWhitelisted pipe rejects the whole POST with a 400.
     */
    //
    // Every optional field below is `.nullable()` as well, because the scoring
    // pad sends explicit NULLs for the fields an exchange type does not use:
    // the outbox drain (`apps/web-staff/src/offline/sync.ts`, the pad's ONE
    // post path) builds the body with `?? null`. Zod's `.optional()` accepts
    // undefined ONLY, so a clean hit — which carries no afterblow and no
    // no-exchange reason — was rejected with a 400, and the SyncEngine treated
    // a 400 as terminal and DROPPED the hit with a console warning. The old
    // class-validator `@IsOptional()` allowed null, so the Zod migration
    // silently changed this contract. Do not narrow these back.
    clockTimeMs: z.number().int().min(0).nullable().optional(),
    durationSincePrevMs: z.number().int().nullable().optional(),
    firstStrikerColor: z.enum(['red', 'blue']).nullable().optional(),
    firstStrikeValue: z.number().int().min(1).max(10).nullable().optional(),
    // Deductive afterblow mode awards the defender 0, so this MUST allow 0 —
    // and a min of 1 would 400 the whole POST. The cap is raised to 10 so
    // configurable button point values pass.
    afterblowValue: z.number().int().min(0).max(10).nullable().optional(),
    /** The targets the button named: the first hit's, and the afterblow's. */
    firstStrikeTarget: hitTargetSchema,
    afterblowTarget: hitTargetSchema,
    noExchangeReason: z.string().nullable().optional(),
    /** Who was on the piste for red, in a team bout; the same for blue. */
    redStamp: slotStampSchema,
    blueStamp: slotStampSchema,
  })
  .strict();
export class CreateExchangeDto extends createZodDto(createExchangeSchema) {}

const voidExchangeSchema = z.object({ reason: z.string().optional() }).strict();
export class VoidExchangeDto extends createZodDto(voidExchangeSchema) {}

const editExchangeSchema = z
  .object({
    type: z.enum(['clean', 'afterblow', 'double', 'no_exchange']),
    firstStrikerColor: z.enum(['red', 'blue']).optional(),
    firstStrikeValue: z.number().int().min(1).max(10).optional(),
    // Deductive afterblow mode awards the defender 0, so this MUST allow 0 —
    // and a min of 1 would 400 the whole POST. The cap is raised to 10 so
    // configurable button point values pass.
    afterblowValue: z.number().int().min(0).max(10).optional(),
    noExchangeReason: z.string().optional(),
    reason: z.string().optional(),
  })
  .strict();
export class EditExchangeDto extends createZodDto(editExchangeSchema) {}

const resetMatchSchema = z
  .object({
    confirmation: z.string(),
    reason: z.string().optional(),
    /**
     * "Yes, discard the later bouts this invalidates."
     *
     * Refused with 403 unless the actor holds `canDiscardDependentResults`, so
     * the capability is enforced server-side rather than by hiding a checkbox.
     * Without it the reset is refused with a 409 naming how many bouts would be
     * lost — the pre-flight read exists so the operator sees that first.
     */
    discardDependentResults: z.boolean().optional(),
  })
  .strict();
export class ResetMatchDto extends createZodDto(resetMatchSchema) {}

/**
 * Records a forfeit OR a result override — `reason` says which.
 *
 * `reason` comes from `@myclash/rulesets` rather than a literal list: this
 * enum was duplicated here and drifted out of sight of the engine that owns
 * it. One owner, imported.
 *
 * The forfeiting side is exactly one of `forfeitingRegistrationId` (a Fighter)
 * and `forfeitingTeamId` (a team, ADR-022): a field named Registration never
 * carries a team id (call 23). On the override path it reads as "the side
 * recorded as losing". Nobody forfeited, but the column, the winner derivation
 * and the void path are all shared, so the shape is too.
 */
const createMatchForfeitSchema = z
  .object({
    forfeitingRegistrationId: z.uuid().optional(),
    forfeitingTeamId: z.uuid().optional(),
    reason: ForfeitReasonSchema,
    canContinue: z.boolean().optional(),
    note: z.string().optional(),
    /**
     * The real result, for an override only. A correction exists to state a
     * score the derivation got wrong, so it cannot come from the ruleset's
     * per-reason policy. A `referee_decision` may leave it out: the score then
     * stays as it stands, and `note` says why (rulings 2055, 2056).
     */
    explicitScores: z
      .object({
        forfeitingScore: z.number().int().min(0),
        opponentScore: z.number().int().min(0),
      })
      .optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const override = isOverrideReason(value.reason);

    if ((value.forfeitingRegistrationId === undefined) === (value.forfeitingTeamId === undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: ['forfeitingTeamId'],
        message: 'Send exactly one of forfeitingRegistrationId and forfeitingTeamId',
      });
    }
    // A team has no Fighter status: "can the Fighter continue?" is not asked of a team (call 4).
    if (value.forfeitingTeamId !== undefined && value.canContinue !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['canContinue'],
        message: 'canContinue is not accepted for a team forfeit',
      });
    }
    if (isWinnerDecision(value) && !value.note?.trim()) {
      ctx.addIssue({
        code: 'custom',
        path: ['note'],
        message: 'note is required for a decision with no scores: it is the reason',
      });
    }
    if (override && !value.explicitScores && !isWinnerDecision(value)) {
      ctx.addIssue({
        code: 'custom',
        path: ['explicitScores'],
        message: 'explicitScores is required for an override reason',
      });
    }
    if (!override && value.explicitScores) {
      ctx.addIssue({
        code: 'custom',
        path: ['explicitScores'],
        message: 'explicitScores is only accepted for an override reason',
      });
    }
    // An override never withdraws anyone — accepting the flag would imply it
    // could. See OVERRIDE_OUTCOME: every override is 'match_only'.
    if (override && value.canContinue !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['canContinue'],
        message: 'canContinue is not accepted for an override reason',
      });
    }
  });
export class CreateMatchForfeitDto extends createZodDto(createMatchForfeitSchema) {}

const adjustClockSchema = z
  .object({
    adjustmentMs: z.number().int(),
    reason: z.string().optional(),
  })
  .strict();
export class AdjustClockDto extends createZodDto(adjustClockSchema) {}

/**
 * `POST /matches/:id/rounds/advance` and `/rounds/end`. `{}` is "Start round
 * N+1" or "End round" pressed with a network: now. The four fields are the
 * same press kept in a pad's queue and sent later: its id, the round it OPENS
 * (an advance) or ENDS, and the pad's times of the press and of this send. All
 * four or none (`lateRoundPressOf`).
 */
export const roundPressSchema = z
  .object({
    clientUuid: z.uuid().optional(),
    round: z.number().int().min(1).optional(),
    pressedAt: z.iso.datetime().optional(),
    sentAt: z.iso.datetime().optional(),
  })
  .strict();
export class RoundPressDto extends createZodDto(roundPressSchema) {}

/**
 * `POST /matches/:id/rounds/end`: the press above, and "Duel lost" (slice 6, call 11). `lost`
 * names the team that loses the open duel, or both (ruling 1310); the duel closes now. Only a
 * series of duels takes it (`duel_lost_not_duels`). `/rounds/advance` keeps `RoundPressDto`.
 */
export const roundEndSchema = roundPressSchema
  .extend({ lost: z.enum(['red', 'blue', 'both']).optional() })
  .strict();
export class RoundEndDto extends createZodDto(roundEndSchema) {}

/**
 * `POST /matches/:id/clock`. The six actions of a clock, pressed with a network. A press the pad
 * made earlier and sends now also names the id the pad gave it and the pad's times of the press and
 * of this send: all three or none (`latePressOf`).
 *
 * A Start also names the copy of the rules the pad's screen showed (`startedUnder`) and whether it
 * was pressed with no network (`pressedWithoutNetwork`). Both are allowed on every action and each
 * without the other: the server reads them on a Start only (`startCopyOf`), and a refused body is
 * held on the tablet with every row of its bout behind it.
 */
export const clockActionSchema = z
  .object({
    action: z.enum(['start', 'halt', 'resume', 'end', 'reopen', 'reset_clock']),
    reason: z.string().optional(),
    /** See `ResetMatchDto` — four of these actions can un-complete a bout. */
    discardDependentResults: z.boolean().optional(),
    clientUuid: z.uuid().optional(),
    pressedAt: z.iso.datetime().optional(),
    sentAt: z.iso.datetime().optional(),
    startedUnder: z.object({ rulesId: z.uuid() }).strict().optional(),
    pressedWithoutNetwork: z.boolean().optional(),
  })
  .strict();
export class ClockActionDto extends createZodDto(clockActionSchema) {}

/**
 * `POST /matches/:id/level-resolution/advance`. `{}` is the step of a level
 * bout pressed with a network: now. The five fields are the same press kept in
 * a pad's queue and sent later: its id, the round it was tapped in, the steps
 * the round had taken before it (0 for the first), and the pad's times of the
 * press and of this send. All five or none (`lateLevelPressOf`).
 */
export const levelPressSchema = z
  .object({
    clientUuid: z.uuid().optional(),
    round: z.number().int().min(1).optional(),
    step: z.number().int().min(0).optional(),
    pressedAt: z.iso.datetime().optional(),
    sentAt: z.iso.datetime().optional(),
  })
  .strict();
export class LevelPressDto extends createZodDto(levelPressSchema) {}

/**
 * `PATCH /matches/:id/schedule` took a bare inline TS type before, which
 * `nestjs-zod` cannot validate: the metatype is plain `Object`, and
 * `ZodOrClassValidationPipe` delegates that to ValidationPipe, which skips it.
 * The body was therefore entirely unchecked — `scheduledAt` could be any
 * string at all, and Postgres decided what it meant.
 *
 * Both fields are nullish because clearing a placement is a real operation:
 * `null` unschedules the match.
 */
const scheduleMatchSchema = z
  .object({
    liceId: z.uuid().nullish(),
    scheduledAt: z.iso.datetime({ offset: true }).nullish(),
  })
  .strict();
export class ScheduleMatchDto extends createZodDto(scheduleMatchSchema) {}

/** The optional body of voiding a Match: absent, it is `{}`. Most callers send none. */
export class VoidMatchDto extends createZodDto(
  z.object({ discardDependentResults: z.boolean().optional() }).strict().default({}),
) {}
