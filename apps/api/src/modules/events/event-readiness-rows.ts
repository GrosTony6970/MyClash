import type { TeamRuleCounts } from '../teams/composition/composition-counts';

/** Raw rows as the service reads them, before they mean anything. */
export interface ReadinessRows {
  /** The event's pistes, and those an active scorekeeper account is assigned to. */
  liceIds: string[];
  scoredLiceIds: string[];
  tournaments: Array<{
    id: string;
    name: string;
    ruleset_code: string | null;
    entrant_kind: 'individual' | 'team';
    /** Absent or null: none stored, the default format. */
    format_json?: unknown;
  }>;
  /** The teams still in of the event's team Tournaments: the read leaves an out team out (1347). */
  teams: Array<{ tournament_id: string }>;
  /** By Tournament id, the team Tournaments that hold a team rule (`compositionCountsOf`). */
  teamRules: ReadonlyMap<string, TeamRuleCounts>;
  /**
   * `person_id` is what makes roster quality answerable without a second query
   * — the service has always fetched it, the type simply did not say so.
   */
  registrations: Array<{
    id: string;
    tournament_id: string;
    person_id: string;
    status: string | null;
  }>;
  /** Disqualifications to decide (a second black card), Tournament by Tournament. */
  pendingReviews: Array<{ tournament_id: string }>;
  /** The Registrations the event's Pools hold. */
  pooledRegistrationIds: string[];
  /** By Tournament id, the places of a Pool's crew under Staffing: the roles each takes. */
  poolPlaces: ReadonlyMap<string, readonly (readonly string[])[]>;
  /**
   * The event's `persons` rows. Includes staff-only and instructor entries, so
   * the fold intersects with active registrations before concluding anything.
   *
   * Empty when the event has no tournaments: with nothing to register for there
   * are no active fighters, so the roster-quality rows would be vacuous and the
   * service skips the query entirely rather than paying for an answer no rule
   * will read.
   */
  persons: Array<{
    id: string;
    club_id: string | null;
    hema_ratings_id: string | null;
    global_person_id: string | null;
    /** The linked global identity's rating id, when there is one. */
    global_persons: { hema_ratings_id: string | null } | null;
  }>;
  phases: Array<{ id: string; tournament_id: string; type: string }>;
  pools: Array<{ id: string; phase_id: string }>;
  /** Swiss rounds GENERATED so far, keyed to their phase. */
  swissRounds: Array<{ id: string; phase_id: string }>;
  /** Matches of the event's phases — pool membership is read from `pool_id`. */
  matches: Array<{
    id: string;
    phase_id: string;
    status: string | null;
    pool_id: string | null;
    lice_id: string | null;
    scheduled_at: string | null;
  }>;
  /** Live referee assignments (pool- or match-scoped) for the event. */
  refereeAssignments: Array<{
    pool_id: string | null;
    match_id: string | null;
    person_id: string;
    role: string | null;
  }>;
}
