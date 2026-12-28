/**
 * league-freshness.ts — is the table on screen still the table the results say?
 *
 * Pure by design, like `event-readiness.ts`: every rule lives here and the
 * service beside it only gathers rows. Recompute is NEVER triggered by a match
 * completing — the only callers are an event status change, the status ticker,
 * and the two manual endpoints — so a league table is stale by DEFAULT and
 * fresh only for as long as nothing has been played since. That is the inverse
 * of what a reader assumes when they look at a standings page, which is the
 * whole reason this exists.
 *
 * Each linked Tournament is measured against its OWN date. An Event that completes
 * counts its own Tournaments alone, so one date for the League called it up to date
 * while a Tournament of another Event, linked since or never counted, was missing.
 */

export type LeagueFreshnessState =
  /** A finalized season. Its table is frozen ON PURPOSE and cannot go stale. */
  | 'frozen'
  /** Linked tournaments exist, and none of them has ever been counted. */
  | 'never_computed'
  /** Every linked tournament was counted, and none has changed since. */
  | 'fresh'
  /** At least one linked tournament changed since it was counted, or never was. */
  | 'stale';

/** One approved-linked tournament: when it was last counted, and when its matches last changed. */
export interface LinkedTournamentChange {
  tournamentId: string;
  name: string;
  /**
   * `league_tournament_links.computed_at` (0367): when the last recompute that read this
   * tournament began, whatever it found; null when none did.
   */
  computedAt: string | null;
  /** MAX(matches.updated_at) across the tournament's phases; null with no matches. */
  lastChangedAt: string | null;
}

export interface LeagueFreshnessInput {
  /** `leagues.finalized_at` — non-null means the season is frozen. */
  finalizedAt: string | null;
  linkedTournaments: LinkedTournamentChange[];
}

export interface LeagueFreshnessReport {
  state: LeagueFreshnessState;
  /**
   * When the last recompute began, of the League or of one Event: the NEWEST date of its
   * links. It vouches for no one tournament: `staleTournamentNames` says which are behind.
   */
  computedAt: string | null;
  /** The tournaments that changed since they were counted, or never were, for the badge. */
  staleTournamentNames: string[];
}

/**
 * A tournament never counted is stale: its points are missing, however old its
 * last match. Else it is when its last match write is strictly AFTER its recompute. Equal timestamps are treated as unchanged: a recompute reads
 * the results it is computing from, so a tie means the same state, and
 * reporting it as stale would leave a badge nobody can ever clear.
 */
function isStale({ computedAt, lastChangedAt }: LinkedTournamentChange): boolean {
  if (!computedAt) return true;
  if (!lastChangedAt) return false;
  return Date.parse(lastChangedAt) > Date.parse(computedAt);
}

/** The newest date, compared as instants: two may be written in different formats. */
function newestComputedAt(tournaments: readonly LinkedTournamentChange[]): string | null {
  return tournaments.reduce<string | null>(
    (newest, { computedAt }) =>
      computedAt && (!newest || Date.parse(computedAt) > Date.parse(newest)) ? computedAt : newest,
    null,
  );
}

export function computeLeagueFreshness(input: LeagueFreshnessInput): LeagueFreshnessReport {
  const computedAt = newestComputedAt(input.linkedTournaments);
  // Frozen wins over everything. A finalized season deliberately stops moving
  // as late linked events tick over (`recomputeForEvent` skips it and
  // `recomputeLeagueRankings` refuses it), so "stale" would be a lie: there is
  // no action to take and the organiser reopens the season or does nothing.
  if (input.finalizedAt) {
    return { state: 'frozen', computedAt, staleTournamentNames: [] };
  }

  // No linked tournaments means nothing can contribute, so there is nothing to
  // be stale about — an empty league reads fresh rather than never-computed,
  // which would nag an organiser to run a recompute that would do nothing.
  if (input.linkedTournaments.length === 0) {
    return { state: 'fresh', computedAt, staleTournamentNames: [] };
  }

  if (!computedAt) {
    return { state: 'never_computed', computedAt, staleTournamentNames: [] };
  }

  const stale = input.linkedTournaments.filter(isStale);
  return {
    state: stale.length > 0 ? 'stale' : 'fresh',
    computedAt,
    staleTournamentNames: stale.map((t) => t.name),
  };
}
