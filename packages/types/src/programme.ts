import type { BlockNameKind } from './programme-names';

export type BlockType = 'admin' | 'competition' | 'workshop' | 'break';
export type ProgrammePhase = 'pool' | 'swiss' | 'bracket' | 'finals';

export interface ProgrammeBlock {
  id: string;
  eventId: string;
  dayIndex: number;
  sortOrder: number;
  blockType: BlockType;
  /**
   * A name the organiser typed, shown as typed; null: named at display, in the reader's language,
   * from `nameKind` or the competition part (`@myclash/types/programme-names`, S4, ruling 85).
   */
  label: string | null;
  /** What an unnamed admin or break bar is (0323); null for every other block. */
  nameKind: BlockNameKind | null;
  competitionId: string | null;
  /** The name of the Tournament `competitionId` names, read with the block (S4); null when none. */
  competitionName: string | null;
  competitionPhase: ProgrammePhase | null;
  /**
   * The pool round a Pools bar places (0314): each round has its own bar. 1 for every bar that
   * is not a Pools bar.
   */
  competitionRound: number;
  /**
   * The pool rounds of its Tournament's format, read with the block: round 1 of two or three is
   * named "round 1" (`blockName`). 1 when the block has no Tournament or its format is damaged.
   */
  competitionRounds: number;
  workshopId: string | null;
  liceCount: number;
  startTime: string;
  endTime: string;
  /** Optional "#rrggbb" override for the bar tint; null = per-kind default. */
  colorHex: string | null;
  generatedAt: string | null;
  /**
   * A competition block whose part (Tournament, phase, round; a Finals block reads the bracket) is
   * not drawn yet: its time is an estimate (ruling 75). Derived at read, never stored.
   */
  estimated: boolean;
}

/** What names a bar in the reader's language: each screen words it (`blockName`). */
export type BarName = Pick<
  ProgrammeBlock,
  | 'blockType'
  | 'label'
  | 'nameKind'
  | 'competitionName'
  | 'competitionPhase'
  | 'competitionRound'
  | 'competitionRounds'
>;

/**
 * What Suggest or Generate has to say of one bar, by its code. A screen words it, in the reader's
 * language, with the bar's name and `overflowMinutes`:
 *   - `too_short`: its bouts need that much more than it has;
 *   - `past_day_end`: `bouts` of its bouts would end after the hours of the day, and have no place;
 *   - `pushed_past_day_end`: the bars before it would push it there, so it stayed where it was;
 *   - `day_not_in_event`: a bar on a day the Event does not have, where nothing was placed;
 *   - `pool_round_overlaps`: a Pools bar that starts before the round before it ends (S2 part 2).
 */
export interface BlockWarning {
  blockId: string;
  bar: BarName;
  code:
    | 'too_short'
    | 'past_day_end'
    | 'pushed_past_day_end'
    | 'day_not_in_event'
    | 'pool_round_overlaps';
  /** `too_short`: where the bar would end with all its bouts. The two of the day's end: that end. */
  suggestedEndTime: string;
  overflowMinutes: number;
  /** `past_day_end`: how many bouts have no place. */
  bouts?: number;
}

/**
 * A note on one Tournament from Suggest (S4, ruling 74), a screen words it with the Tournament's
 * name: its format is damaged, or it has fewer than two to count and nothing drawn. Either way it
 * got no estimated block. A list of its own: a `BlockWarning` needs a block, and these have none.
 */
export interface TournamentWarning {
  code: 'too_few_entrants' | 'format_damaged';
  tournamentId: string;
  tournamentName: string;
}

/** A part that Suggest could not hold in the Event's days, or not whole. It names itself as a bar does. */
export interface PartOver extends Pick<
  ProgrammeBlock,
  'competitionName' | 'competitionPhase' | 'competitionRound' | 'competitionRounds'
> {
  competitionId: string;
  /** The minutes that are missing: all it needs when it is left out. */
  minutes: number;
  /** It has no bar at all. Otherwise its bar is too short. */
  leftOut: boolean;
}

/** One number of the sheet that a proposal changes, in the order they are proposed (ruling 1856). */
export type FitStep =
  | 'day_start'
  | 'day_end'
  | 'lunch'
  | 'breaks'
  | 'pool_rest'
  | 'pool_bouts'
  | 'swiss_bouts'
  | 'elimination_bouts'
  | 'finals_bouts';

/** A way to make the programme fit in the Event's days: one change, or several together. */
export interface FitProposal {
  /** `value`: the new time or minutes; for the bouts, how many minutes shorter. */
  changes: Array<{ step: FitStep; value: string | number }>;
  /** The whole sheet with the changes in it: what "Apply" writes. */
  sheet: SuggestConfig;
  /** The minutes that are no longer missing, as the planner lays the day again. */
  gives: number;
  /** All of it fits then. */
  enough: boolean;
}

/** The `code` of the 409 that refuses a programme saved over what somebody else changed (ruling 1859). */
export const PROGRAMME_CHANGED_CODE = 'programme_changed';

/** The `code` of a refusal about one bar that somebody else moved or deleted meanwhile. */
export const BAR_CHANGED_CODE = 'bar_changed';

export interface ProgrammeSuggestion {
  blocks: ProgrammeBlock[];
  warnings: BlockWarning[];
  tournamentWarnings: TournamentWarning[];
  /** What does not fit in the Event's days; empty when all does. */
  over: PartOver[];
  /** The ways to make it fit, the one that changes least first; empty when all fits. */
  fit: FitProposal[];
}

export interface BlockDiagnostic {
  blockId: string;
  bar: BarName;
  fetchedMatches: number;
  scheduledMatches: number;
  /** Bouts running, paused or finished: Generate leaves them where they are (ADR-020). */
  startedMatches: number;
  /** Bouts placed by hand and not started: Generate leaves them too (ruling 1852). */
  pinnedMatches: number;
  licesAvailable: number;
}

export interface GenerateResult {
  matchesScheduled: number;
  warnings: BlockWarning[];
  /**
   * Per-block summary. Lets the operator see why a competition block
   * produced zero scheduled matches (no draws yet, no lices for the
   * event, block too narrow, etc.) instead of just seeing a `0`.
   * Optional for backward compatibility on consumers that don't read
   * it yet.
   */
  blockDiagnostics?: BlockDiagnostic[];
}

/**
 * One Tournament's own bout lengths on the planner sheet (ADR-018). Every length
 * is optional: a blank one reads the Event's number.
 */
export interface TournamentLengths {
  tournamentId: string;
  poolMatchDurationMinutes?: number;
  swissMatchDurationMinutes?: number;
  eliminationMatchDurationMinutes?: number;
  finalsMatchDurationMinutes?: number;
  /** This Tournament's rest break. Absent reads the Event's; 0 is no break. */
  minRestMinutes?: number;
}

/**
 * The planner's sheet: the one place an organiser types a bout length (ADR-018),
 * in ADR-021's three groups. Stored per Event in `event_programme_configs`; the
 * API's `programmeConfigSchema` validates every write and owns the defaults.
 */
export interface SuggestConfig {
  // ── Day ──
  dayStartTime: string;
  dayEndTime: string;
  /**
   * The days whose hours are not the Event's two above (ruling 1875), one row per day at most. A blank
   * start or end is the Event's. Nothing is placed outside the hours of its day: `hoursOfDay` (@myclash/schedule-core) reads them.
   */
  dayHours: Array<{ dayIndex: number; start?: string; end?: string }>;
  middayBreakStart: string;
  /** How long the midday break lasts, from `middayBreakStart`, in minutes. */
  middayBreakMinutes: number;

  // ── Bouts ── every length is whole minutes above zero.
  /** A pool bout. */
  poolMatchDurationMinutes: number;
  /** A Swiss-round bout. Absent means the pool length. */
  swissMatchDurationMinutes?: number;
  /** A bracket bout that is not a final. */
  eliminationMatchDurationMinutes: number;
  /** A bout the planner's classifier calls a final (gold, bronze, grand final). */
  finalsMatchDurationMinutes: number;
  matchGapSeconds: number;
  /**
   * The rest break in the middle of a Pool's queue on each piste (ADR-018).
   * Zero is no break, which is what an emptied box on the planner means.
   */
  minRestMinutes: number;
  /** A Tournament's own lengths, read before the Event's. One row per Tournament. */
  tournaments: TournamentLengths[];

  // ── Blocks ──
  breakBetweenSessionsMinutes: number;
  refereeMeetingDurationMinutes: number;
  /** Registration and gear check: one block, in minutes. */
  arrivalAndGearCheckMinutes: number;
}

/**
 * The planner's sheet as it starts from it (`GET /programme/planner/sheet`, ruling 166b): the
 * sheet whole and the Event's Tournaments, read as a member of the Event's club. The planner
 * saves the sheet whole, so it never starts from the public reads, which leave a draft
 * Tournament out for a stranger.
 */
export interface ProgrammePlannerSheet {
  sheet: SuggestConfig;
  /** In the Event's list order. */
  tournaments: Array<{ id: string; name: string }>;
}
