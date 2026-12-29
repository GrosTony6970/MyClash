import {
  computeEventReadiness,
  type ReadinessCheck,
  type ReadinessLevel,
  type ReadinessRosterSnapshot,
  type ReadinessRows,
  type ReadinessSnapshot,
  type ReadinessTournamentSnapshot,
} from './event-readiness';
import { buildReadinessSnapshot } from './event-readiness-snapshot';

/** A tournament that passes every check, so each test varies one thing. */
export function readyTournament(
  overrides: Partial<ReadinessTournamentSnapshot> = {},
): ReadinessTournamentSnapshot {
  return {
    id: 't1',
    name: 'Longsword Open',
    rulesetCode: 'TF_v1',
    activeFighterCount: 16,
    entrantKind: 'individual',
    teamCount: 0,
    hasPoolPhase: true,
    hasSwissPhase: false,
    hasElimPhase: true,
    poolCount: 4,
    swissRoundCount: 0,
    poolsShortOfReferees: 0,
    emptyRefereePlaces: 0,
    fightersInNoPool: 0,
    boutCount: 24,
    unplacedBoutCount: 0,
    ...overrides,
  };
}

/** A roster with nothing missing, so each test varies one gap. */
export function readyRoster(
  overrides: Partial<ReadinessRosterSnapshot> = {},
): ReadinessRosterSnapshot {
  return {
    activeFighterCount: 16,
    withoutClub: 0,
    withoutRatingsId: 0,
    withoutGlobalIdentity: 0,
    ...overrides,
  };
}

export function readySnapshot(overrides: Partial<ReadinessSnapshot> = {}): ReadinessSnapshot {
  return {
    liceCount: 2,
    licesWithoutScorer: 0,
    pendingReviewCount: 0,
    tournaments: [readyTournament()],
    roster: readyRoster(),
    ...overrides,
  };
}

export function find(checks: ReadinessCheck[], key: string): ReadinessCheck | undefined {
  return checks.find((check) => check.key === key);
}

export function levelOf(snapshot: ReadinessSnapshot, key: string): ReadinessLevel | undefined {
  return find(computeEventReadiness(snapshot).checks, key)?.level;
}

/** A roster row with nothing missing, so each test varies one gap. */
export function readyPerson(
  id: string,
  overrides: Partial<ReadinessRows['persons'][number]> = {},
): ReadinessRows['persons'][number] {
  return {
    id,
    club_id: 'club-1',
    hema_ratings_id: 'HR-1',
    global_person_id: 'gp-1',
    global_persons: { hema_ratings_id: 'HR-1' },
    ...overrides,
  };
}

/** One tournament, one pool phase, one pool, two matches — the smallest real event. */
export function baseRows(overrides: Partial<ReadinessRows> = {}): ReadinessRows {
  return {
    liceIds: ['l1'],
    scoredLiceIds: ['l1'],
    pendingReviews: [],
    // One place per Pool, so one referee holds them all.
    poolPlaces: new Map([['t1', [['arbitre_declarant']]]]),
    pooledRegistrationIds: ['r-per1', 'r-per2'],
    tournaments: [
      { id: 't1', name: 'Longsword', ruleset_code: 'TF_v1', entrant_kind: 'individual' },
    ],
    teams: [],
    teamRules: new Map(),
    registrations: [
      { id: 'r-per1', tournament_id: 't1', person_id: 'per1', status: 'confirmed' },
      { id: 'r-per2', tournament_id: 't1', person_id: 'per2', status: 'confirmed' },
    ],
    persons: [readyPerson('per1'), readyPerson('per2')],
    phases: [{ id: 'ph-pool', tournament_id: 't1', type: 'pool' }],
    pools: [{ id: 'p1', phase_id: 'ph-pool' }],
    swissRounds: [],
    matches: [
      {
        id: 'm1',
        phase_id: 'ph-pool',
        status: 'scheduled',
        pool_id: 'p1',
        lice_id: 'l1',
        scheduled_at: '2026-08-01T09:00:00Z',
      },
      {
        id: 'm2',
        phase_id: 'ph-pool',
        status: 'scheduled',
        pool_id: 'p1',
        lice_id: 'l1',
        scheduled_at: '2026-08-01T09:20:00Z',
      },
    ],
    refereeAssignments: [
      { pool_id: 'p1', match_id: null, person_id: 'ref', role: 'arbitre_declarant' },
    ],
    ...overrides,
  };
}

export function onlyTournament(rows: ReadinessRows): ReadinessTournamentSnapshot {
  const [tournament] = buildReadinessSnapshot(rows).tournaments;
  if (!tournament) throw new Error('expected one tournament in the snapshot');
  return tournament;
}
