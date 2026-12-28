/**
 * The shapes the schedule workspace reads off the API, in one place.
 *
 * These used to be declared inside `grid.tsx` above the component. They are
 * lifted here because the split gives them more than one reader: the panel, the
 * two views and the data hook all name them, and a type that lives inside the
 * component it is being extracted from cannot be imported by its own children.
 *
 * They are deliberately the API's shape, not a domain model — `ProgrammeBlockRow`
 * carries `startTime`/`endTime` as HH:MM strings on a day index because that is
 * what `/events/:eventId/programme` returns.
 */

import type { BoutSideSource } from '@myclash/types';
import type { BlockNameKind } from '@myclash/types/programme-names';
import type { PoolTier } from '@myclash/types/tournament-format';
import type { HeaderRunRest } from './compute-header-runs';

export interface Lice {
  id: string;
  name: string;
  /** "#rrggbb": what spectators and the crew see it in. */
  color_hex?: string | null;
  sortOrder: number;
  /**
   * Slice 8 of the venues feature: when a lice is attached to an
   * org-level venue, the schedule grid groups consecutive same-venue
   * lice columns under a single venue header row. Backend projects
   * this via `venues(id, name)` on /events/:eventId/lices.
   */
  venues?: { id: string; name: string } | null;
  /**
   * The sub-room of that venue, when the hall is split into named areas
   * (migration 0169). The grid's venue band ignores it — it only groups by
   * hall — but the placement editor round-trips it, and the public display
   * picker headings it.
   */
  venue_areas?: { id: string; name: string } | null;
}

/**
 * Slice 7: non-fight programme blocks rendered on the grid.
 * `dayIndex` indexes into the event's `days` array (computed from the event
 * start/end). `startTime` / `endTime` are HH:MM strings on that day.
 */
export interface ProgrammeBlockRow {
  id: string;
  dayIndex: number;
  blockType: 'admin' | 'competition' | 'workshop' | 'break';
  /** The name the board shows, in the reader's language (`namedRows`, S4, ruling 85). */
  label: string;
  /** The name as stored: typed, or null (named at display). */
  storedLabel?: string | null;
  /** What an unnamed bar is (0323). */
  nameKind?: BlockNameKind | null;
  startTime: string;
  endTime: string;
  colorHex?: string | null;
}

/**
 * A Pool-phase programme bar of one Tournament (`competitionPhase` `pool`). The board draws no
 * competition bar, but a Pool ends no earlier than the bar it overlaps (operator, 2026-11-27), for
 * the person check and the live referee check alike. `startTime` / `endTime` are HH:MM on day
 * `dayIndex`, on the Event's clock.
 */
export interface PoolBarRow {
  /** The Tournament the bar is for. */
  competitionId: string;
  /** The pool round the bar places (0314): a Pool ends with its own round's bar. */
  competitionRound: number;
  dayIndex: number;
  startTime: string;
  endTime: string;
}

/**
 * One contiguous run of same-pool / same-bracket-round fights on a single lice,
 * drawn as a labelled band with a drag handle.
 *
 * Contiguity is the whole point: separating a match — another lice, a time gap,
 * another fight wedged in — splits the run, so each cluster keeps its own
 * header, and dragging or clearing one scopes to that cluster alone.
 */
export interface HeaderRunGroup {
  key: string;
  label: string;
  tournamentName: string | null;
  tournamentColor: string | null;
  startSlot: number;
  /** Exclusive end slot — the last match's slot plus its span. The band's
   *  bottom edge sits here so it visually wraps the run. */
  endSlot: number;
  liceIndex: number;
  matchCount: number;
  matchIds: string[];
  /** The Pool's rest inside the run — the rows it leaves empty, drawn as a
   *  labelled band — and its real length in minutes. See ./compute-header-runs. */
  rests: HeaderRunRest[];
}

/**
 * A pool whose fights are ALL still unscheduled, so the left panel offers it as
 * one draggable block instead of a chip per fight. The moment the operator
 * places one of them by hand the pool loses its block and the rest fall back to
 * individual chips — the grouping is a convenience, never a constraint.
 */
export interface UnscheduledPool {
  poolId: string;
  poolName: string;
  /** Its pool round (S2 part 2); a bout of before the rounds reads as round 1. */
  poolRound: number;
  /** Its level in a round with levels (S2 part 3), null in any other. */
  poolTier: PoolTier | null;
  tournamentName: string | null;
  matchIds: string[];
}

/**
 * The bracket analogue: unscheduled bracket fights grouped by phase round
 * (Play-ins / Round of 16 / …). The key carries the tournament name so two
 * same-weapon tournaments do not merge their rounds; `order` sorts play-ins
 * before the final rather than alphabetically.
 */
export interface UnscheduledBracketRound {
  key: string;
  label: string;
  order: number;
  tournamentName: string | null;
  matchIds: string[];
}

/** What a completed bout was worth to one side. */
export type BoutResult = 'win' | 'loss' | 'draw';

export interface ScheduleMatch {
  id: string;
  matchNumberLabel: string;
  /** Canonical match code (LSW-P1-M1 for pools, LSW-B-QF-M1 for brackets).
   *  Backend computes it via formatRoundCode; the sidebar + grid use it as the
   *  display label, falling back to matchNumberLabel for legacy payloads. */
  roundCode?: string;
  status: string;
  liceId: string | null;
  scheduledAt: string | null;
  /** Actual run timing — drives the per-lice drift indicator. */
  startedAt: string | null;
  endedAt: string | null;
  /** The Fighter, or who the side waits for in the reader's language (`namedSides`). */
  redFighterName: string | null;
  blueFighterName: string | null;
  redSource?: BoutSideSource | null;
  blueSource?: BoutSideSource | null;
  /** Each side's key (`sideKey`): a Registration id, or a team id in a team Tournament;
   *  null while a side is not known yet (a bracket placeholder). */
  redSideId: string | null;
  blueSideId: string | null;
  tournamentName: string | null;
  /** Parent tournament's identity color (ColorToken string). Drives
   *  the card tint so every card from the same tournament reads as
   *  one family. Null falls back to the default token via the tint
   *  helpers in @myclash/ui. */
  tournamentColor: string | null;
  durationMinutes: number;
  /** The run window's typed length, already applied to `durationMinutes`; null when the
   *  planner's sheet decides. The window opens on it. */
  plannedDurationOverrideMinutes: number | null;
  /** Placed by hand: Generate leaves it there, and its card shows a pin (ruling 1852). */
  pinned?: boolean;
  phaseType: string | null;
  /** Populated for pool-type matches; drives the per-pool colour tint
   *  on the grid card. Null for bracket / finals matches. */
  poolId: string | null;
  poolName: string | null;
  /**
   * The pool round of a Pool bout (0313): its Pool ends with its own round's bar. Null for a
   * Swiss or bracket bout; absent from an answer of before the rounds, which reads as round 1.
   */
  poolRound?: number | null;
  /** That Pool's level in a round with levels (S2 part 3); null or absent otherwise. */
  poolTier?: PoolTier | null;
  /** The bout's Phase: a Swiss or bracket phase is one block on the person check. */
  phaseId: string | null;
  /** The bout's Tournament: its Pool-phase bars (`PoolBarRow`) are keyed by it. */
  tournamentId: string | null;
  /** Each side's result, from the stored winner (decided on the server); null until completed. */
  outcome: { red: BoutResult; blue: BoutResult } | null;
  /** The rest the sheet gives this bout's Pool in its middle, in minutes (the
   *  crew's pause the server lays after half the bouts). The Pool's header
   *  strip spans it and the grid draws it. Null outside a Pool. */
  poolRestMinutes: number | null;
}
