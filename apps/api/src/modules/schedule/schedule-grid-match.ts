import type { BoutSideSource } from '@myclash/types';
import type { PoolTier } from '@myclash/types/tournament-format';

/** One row of `GET /events/:eventId/schedule`, as `ScheduleGridService` builds it. */
export interface ScheduleGridMatch {
  id: string;
  matchNumberLabel: string;
  /**
   * Canonical match code via formatRoundCode (LSW-P1-M1 for
   * pools, LSW-B-QF-M1 for brackets). Built per-row in the service
   * so the sidebar + grid both read the same identifier the
   * scoring app and exports already show.
   */
  roundCode: string;
  status: string;
  liceId: string | null;
  scheduledAt: string | null;
  /** Actual run timing — present once the match has started/ended; drives
   *  the schedule's per-lice "running late" drift indicator. */
  startedAt: string | null;
  endedAt: string | null;
  /** Null while nobody is on the side: `redSource` and `blueSource` then say who it waits for. */
  redFighterName: string | null;
  blueFighterName: string | null;
  /** Who a side of a bracket bout waits for; null when its Fighter is known, and outside a bracket. */
  redSource: BoutSideSource | null;
  blueSource: BoutSideSource | null;
  /**
   * Each side's key (`sideKey`): a Registration id, or a team id in a team Tournament (ADR-022);
   * null while a side is not known yet (a bracket placeholder). It was `redRegistrationId`, with
   * `''` for a side not known.
   */
  redSideId: string | null;
  blueSideId: string | null;
  tournamentName: string | null;
  /** Tournament identity colour (ColorToken string). Lets the grid
   *  tint every match card by its parent tournament so the schedule
   *  reads as a horizontal flow of tournaments. Null when the
   *  tournament has no color set; the FE's tint helpers fall back
   *  to the default token. */
  tournamentColor: string | null;
  /** Tournament slug — lets a read-only grid (e.g. the public event
   *  schedule) link a block to its `/e/{slug}/t/{tournamentSlug}` page.
   *  Null when the tournament is missing/unresolved. */
  tournamentSlug: string | null;
  durationMinutes: number;
  /** The run window's typed length, already applied to `durationMinutes`; null when the sheet decides. */
  plannedDurationOverrideMinutes: number | null;
  /** Placed by hand: Generate leaves it there, and the board shows a pin on it (ruling 1852). */
  pinned: boolean;
  /** 'pool' / 'single_elim' / 'double_elim' — drives the bracket-vs-pool chip on the grid. */
  phaseType: string | null;
  /** Populated for pool-type matches so the grid can group + colour-tint
   *  matches by pool. Null for bracket / finals matches. */
  poolId: string | null;
  poolName: string | null;
  /**
   * The pool round of a Pool bout (0313): the board ends its Pool with its own round's bar
   * (`poolBarKey`). Null for a Swiss or bracket bout.
   */
  poolRound: number | null;
  /** That Pool's level in a round with levels (S2 part 3): the card says it. Null otherwise. */
  poolTier: PoolTier | null;
  /** The bout's Phase: a Swiss or bracket phase is one block on the board's person check. */
  phaseId: string | null;
  /** The bout's Tournament: a Pool-phase programme bar is keyed by it. */
  tournamentId: string | null;
  /**
   * Each side's result (`boardOutcome`, from the stored winner and the end reason); null until
   * the bout is completed. The board cuts a bracket for a person at the bout her side lost.
   */
  outcome: { red: 'win' | 'loss' | 'draw'; blue: 'win' | 'loss' | 'draw' } | null;
  /**
   * The rest the sheet gives this bout's Pool in its middle, in minutes — the
   * crew's pause the server lays after half the Pool's bouts (`sheetRestFor`,
   * the same number `layRun` and Generate use). The board draws it and keeps
   * the Pool's header in one piece across it. Null outside a Pool.
   */
  poolRestMinutes: number | null;
}
