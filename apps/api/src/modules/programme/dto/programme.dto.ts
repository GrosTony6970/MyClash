import { BLOCK_NAME_KINDS, namesItself } from '@myclash/types/programme-names';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import type { SuggestConfig, TournamentLengths } from '@myclash/types';

/** A time of the Event's day, midnight at its end included: the board's last row. A bar that would
 *  start there is refused where its move, or its window, is judged, with a sentence of its own. */
const HH_MM = /^(([01]\d|2[0-3]):[0-5]\d|24:00)$/;
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

/** No number of the sheet is longer than a day: the planner walks some of them minute by minute. */
const DAY_MINUTES = 24 * 60;
/** Minutes where zero means "none". */
const minutesOrNone = z.number().int().min(0).max(DAY_MINUTES);
/** Far more rows than an Event has Tournaments. */
const MAX_TOURNAMENT_ROWS = 500;

/**
 * A bout length on the sheet: whole minutes, above zero. Zero would hide a clash
 * rather than show one (a zero-length window at 10:00 does not overlap a bout
 * that starts at 10:00), and `matchWindowMs` refuses it outright.
 */
export const lengthMinutes = z.number().int().positive().max(DAY_MINUTES);

/** More days than any Event has. */
const MAX_DAY_ROWS = 60;

/** One Tournament's own lengths. A blank one reads the Event's number. */
const tournamentLengthsSchema = z
  .object({
    tournamentId: z.uuid(),
    poolMatchDurationMinutes: lengthMinutes.optional(),
    swissMatchDurationMinutes: lengthMinutes.optional(),
    eliminationMatchDurationMinutes: lengthMinutes.optional(),
    finalsMatchDurationMinutes: lengthMinutes.optional(),
    // Not a length: zero is meaningful here, and it means no break.
    minRestMinutes: minutesOrNone.optional(),
  })
  .strict();

/**
 * The planner's sheet (ADR-018): ADR-021's fields in three groups, and the one
 * owner of their defaults.
 *
 * Suggest takes it as its body and `PUT …/programme/config` stores it, so the two
 * cannot disagree on a field. A missing row, or a stored sheet missing a field,
 * reads as these defaults, because `getConfig` parses what it loads.
 *
 * Zod 4's `.default()` does NOT validate the value it returns, so a default of 0
 * on a positive length would parse. `programme.dto.test.ts` parses the defaults
 * back through the schema to catch that.
 */
const programmeConfigFields = {
  // Day
  dayStartTime: z.string().regex(HH_MM).default('08:00'),
  dayEndTime: z.string().regex(HH_MM).default('19:00'),
  dayHours: z
    .array(
      z
        .object({
          dayIndex: z.number().int().min(0).max(MAX_DAY_ROWS),
          start: z.string().regex(HH_MM).optional(),
          end: z.string().regex(HH_MM).optional(),
        })
        .strict(),
    )
    .max(MAX_DAY_ROWS)
    .refine((rows) => new Set(rows.map((r) => r.dayIndex)).size === rows.length, {
      message: 'A day has one pair of hours, not several',
    })
    .default([]),
  middayBreakStart: z.string().regex(HH_MM).default('12:00'),
  middayBreakMinutes: minutesOrNone.default(60),
  // Bouts
  poolMatchDurationMinutes: lengthMinutes.default(5),
  // No default, on purpose: absent means a Swiss bout takes the pool length.
  swissMatchDurationMinutes: lengthMinutes.optional(),
  eliminationMatchDurationMinutes: lengthMinutes.default(8),
  finalsMatchDurationMinutes: lengthMinutes.default(10),
  matchGapSeconds: z
    .number()
    .int()
    .min(0)
    .max(DAY_MINUTES * 60)
    .default(10),
  // Zero is no break, and an emptied box on the planner saves zero. A
  // Tournament's own row may carry its own.
  minRestMinutes: minutesOrNone.default(10),
  tournaments: z
    .array(tournamentLengthsSchema)
    .max(MAX_TOURNAMENT_ROWS)
    .refine((rows) => new Set(rows.map((r) => r.tournamentId)).size === rows.length, {
      message: 'A Tournament has one row of lengths, not several',
    })
    .default([]),
  // Blocks
  breakBetweenSessionsMinutes: minutesOrNone.default(10),
  refereeMeetingDurationMinutes: minutesOrNone.default(30),
  arrivalAndGearCheckMinutes: minutesOrNone.default(90),
};

export const programmeConfigSchema = z.object(programmeConfigFields).strict();

/**
 * The sheet as it is read back from the database. A field the schema no longer
 * has is dropped rather than refused, so a sheet stored under an older field
 * list (a restored archive, say) still opens and the next save writes it clean.
 * Refusing it would leave the planner unable to load the sheet, and so unable
 * to save the one that fixes it. A value out of range is still refused.
 */
export const storedProgrammeConfigSchema = z.object(programmeConfigFields);

export const PROGRAMME_CONFIG_DEFAULTS: SuggestConfig = programmeConfigSchema.parse({});

/** Suggest's body and the stored sheet. One schema, so one field list. */
export class ProgrammeConfigDto extends createZodDto(programmeConfigSchema) {}

/**
 * The schema and the shared type name the same fields, in both directions.
 * A `never` ASSIGNMENT would pin nothing, because `never` is assignable to every
 * type (see `packages/types/src/league-ranking.ts`). Constraining a type
 * PARAMETER is what fails to compile.
 */
type AssertNever<T extends never> = T;
type SheetField = keyof z.output<typeof programmeConfigSchema>;
type TournamentLengthsField = keyof z.output<typeof tournamentLengthsSchema>;
export type ProgrammeConfigMatchesSuggestConfig = [
  AssertNever<Exclude<SheetField, keyof SuggestConfig>>,
  AssertNever<Exclude<keyof SuggestConfig, SheetField>>,
  AssertNever<Exclude<TournamentLengthsField, keyof TournamentLengths>>,
  AssertNever<Exclude<keyof TournamentLengths, TournamentLengthsField>>,
];

/** A block with no typed name that cannot name itself (0323's `event_programme_blocks_named`). */
export const NO_NAME =
  'This bar needs a name: only a competition block, or a bar of a known kind, is named by itself';
const named = {
  check: (block: Parameters<typeof namesItself>[0] & { label: string | null }) =>
    block.label !== null || namesItself(block),
  refusal: { message: NO_NAME, path: ['label'] },
};

const programmeBlockSchema = z
  .object({
    id: z.string().min(1),
    dayIndex: z.number().int().min(0),
    sortOrder: z.number().int().min(0),
    blockType: z.enum(['admin', 'competition', 'workshop', 'break']),
    // A typed name, or none: named at display in the reader's language (S4, ruling 85).
    label: z.string().trim().min(1).nullable(),
    nameKind: z.enum(BLOCK_NAME_KINDS).nullish(),
    competitionId: z.uuid().nullish(),
    competitionPhase: z.enum(['pool', 'swiss', 'bracket', 'finals']).nullish(),
    // The pool round of a Pools bar (0314). Left out on a bar that exists, its stored round stays:
    // a page opened before the rounds sends none, and must not move round 2's bar to round 1.
    competitionRound: z.number().int().min(1).max(3).optional(),
    workshopId: z.uuid().nullish(),
    liceCount: z.number().int().min(0),
    startTime: z.string().regex(HH_MM),
    endTime: z.string().regex(HH_MM),
    colorHex: z.string().regex(HEX_COLOR).nullish(),
  })
  .strict()
  .refine(named.check, named.refusal);
export class ProgrammeBlockDto extends createZodDto(programmeBlockSchema) {}

/** Far more bars than a programme has. */
const MAX_BARS = 1000;

const saveProgrammeSchema = z
  .object({
    blocks: z.array(programmeBlockSchema).max(MAX_BARS),
    // The bars as the planner read them: a save over what somebody else changed since is refused.
    seen: z.array(programmeBlockSchema).max(MAX_BARS),
  })
  .strict();
export class SaveProgrammeDto extends createZodDto(saveProgrammeSchema) {}

/**
 * Move a single programme block to a new start time on the same day.
 * Cascade-shifts every match scheduled at or after the block's OLD
 * start by the same Δ — keeps the visual ordering of the grid intact
 * when the operator drags a fixed bar. The bar keeps its length, unless
 * `newEndTime` (the bar's window) says where it ends.
 */
const moveBlockSchema = z
  .object({
    newStartTime: z.string().regex(HH_MM),
    newEndTime: z.string().regex(HH_MM).optional(),
  })
  .strict();
export class MoveBlockDto extends createZodDto(moveBlockSchema) {}

/**
 * Push the rest of one day back by a measured delay, bars and bouts together.
 *
 * `fromTime` is the cut: everything starting at or after it moves. Bars need
 * that cut because a bar has no status to say it has already happened; a bout
 * is protected by its status as well, so one already fought or on a piste
 * stays where it is whatever the cut says.
 *
 * `deltaMinutes` is bounded at twelve hours in either direction. A day cannot
 * absorb more than that without crossing midnight, which the writer refuses
 * anyway — the bound is here so a mistyped figure is rejected by its shape
 * rather than by its consequences.
 */
const delayDaySchema = z
  .object({
    dayIndex: z.number().int().min(0),
    fromTime: z.string().regex(HH_MM),
    deltaMinutes: z.number().int().min(-720).max(720),
  })
  .strict();
export class DelayDayDto extends createZodDto(delayDaySchema) {}

/**
 * Resize a block by setting a new end and/or start time. The operator drags
 * the block's bottom edge (newEndTime) or top edge (newStartTime) on the grid;
 * the FE rounds to a 15-min slot and PATCHes the new HH:MM. Whichever field is
 * omitted keeps its current value, so a top-edge drag sends newStartTime alone.
 */
const resizeBlockSchema = z
  .object({
    newStartTime: z.string().regex(HH_MM).optional(),
    newEndTime: z.string().regex(HH_MM).optional(),
  })
  .strict();
export class ResizeBlockDto extends createZodDto(resizeBlockSchema) {}

/**
 * Re-fan a group of matches (a pool or a bracket sub-tree) across the given
 * lices from a start time. `mode` 'pool' keeps the group on one lice; 'bracket-
 * branch' applies branch-aware grouping (each quarter-final sub-tree on one
 * lice). The group lands after whatever already occupies those lices.
 */
const scheduleGroupSchema = z
  .object({
    matchIds: z.array(z.uuid()),
    liceIds: z.array(z.uuid()),
    startTime: z.string().regex(/^\d{4}-\d{2}-\d{2}T/),
    mode: z.enum(['pool', 'bracket-branch']),
    // A hand gave the group its pistes: Generate leaves it there (ruling 1852). Left out by
    // "Schedule selected", which lets MyClash place it.
    pinned: z.literal(true).optional(),
  })
  .strict();
export class ScheduleGroupDto extends createZodDto(scheduleGroupSchema) {}

/** Update a single programme block (admin / break / workshop bar): label + color. */
const updateBlockLabelSchema = z
  .object({
    // Null takes a typed name away: the block is named at display again (ruling 85).
    label: z.string().trim().min(1).nullable(),
    colorHex: z.string().regex(HEX_COLOR).nullish(),
  })
  .strict();
export class UpdateBlockLabelDto extends createZodDto(updateBlockLabelSchema) {}

/**
 * Create ONE programme block (used by the grid's "double-click → add break"
 * affordance and by Undo after a block is deleted). Unlike the bulk save this
 * appends a single row; `sortOrder` is assigned server-side (next on the day).
 * Competition-only fields default to the non-competition zero values.
 */
const createBlockSchema = z
  .object({
    dayIndex: z.number().int().min(0),
    blockType: z.enum(['admin', 'competition', 'workshop', 'break']),
    // A bar with no typed name is named by its kind (ruling 85).
    label: z.string().trim().min(1).nullable(),
    nameKind: z.enum(BLOCK_NAME_KINDS).nullish(),
    startTime: z.string().regex(HH_MM),
    endTime: z.string().regex(HH_MM),
    liceCount: z.number().int().min(0).optional(),
    competitionId: z.uuid().nullish(),
    competitionPhase: z.enum(['pool', 'swiss', 'bracket', 'finals']).nullish(),
    competitionRound: z.number().int().min(1).max(3).optional(),
    workshopId: z.uuid().nullish(),
    colorHex: z.string().regex(HEX_COLOR).nullish(),
  })
  .strict()
  .refine(named.check, named.refusal)
  // One stored the other way round made the next save of the whole programme refused.
  .refine((block) => block.endTime > block.startTime, {
    message: 'A bar must end after it starts',
    path: ['endTime'],
  });
export class CreateBlockDto extends createZodDto(createBlockSchema) {}

/** The optional body of Generate: the Event days to (re)generate, all of them when absent. */
export class GenerateProgrammeDto extends createZodDto(
  z
    .object({ dayIndices: z.array(z.number().int().nonnegative()).max(366).optional() })
    .strict()
    .default({}),
) {}
