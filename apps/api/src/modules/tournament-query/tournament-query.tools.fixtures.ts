import { vi } from 'vitest';
import type { TournamentContext } from './tournament-query.types';

// Shared fixtures of the tool service tests.
export function awaitableChain(result: { data: unknown; error: unknown }) {
  const chain = Object.assign(Promise.resolve(result), {}) as Record<string, unknown> &
    Promise<typeof result>;
  for (const key of ['select', 'eq', 'in', 'or', 'order', 'limit']) {
    (chain as unknown as Record<string, unknown>)[key] = vi.fn().mockReturnValue(chain);
  }
  return chain;
}

// Real UUIDs, so a leaked id is one expectNoRawIds can see.
export const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const POOL_A = uuid(1);
export const POOL_B = uuid(2);
export const REG_ADA = uuid(11);
export const REG_GRACE_H = uuid(12);
export const REG_GRACE_M = uuid(13);
export const REG_LONELY = uuid(14);
export const GP_JEAN = uuid(21);
export const GP_MARIE = uuid(22);
export const M1 = uuid(31);
export const M2 = uuid(32);
export const M3 = uuid(33);

export const tournament: TournamentContext = {
  tournamentId: uuid(100),
  eventId: uuid(101),
  organizationId: uuid(102),
  timeZone: 'Europe/Paris',
  name: 'Longsword Open',
  weapon: 'longsword',
  weapons: ['longsword'],
  poolNames: ['Pool A'],
  liceNumbers: [1],
  divisions: [],
};

// The projection vw_tournament_query_referees actually has, confirmed against a
// replayed database: 0063 replaced user_id with person_id. Nothing here may
// carry a user_id field — a fixture that invents one cannot catch the bug that
// made this tool return "no assignments" for every judge.
export const refereeRows = [
  {
    tournament_id: tournament.tournamentId,
    event_id: tournament.eventId,
    person_id: GP_JEAN,
    judge_name: 'Jean Dupont',
    pool_id: POOL_A,
    pool_name: 'Pool A',
    match_id: M1,
    role: 'arbitre_declarant',
    status: 'confirmed',
  },
  {
    tournament_id: tournament.tournamentId,
    event_id: tournament.eventId,
    person_id: GP_JEAN,
    judge_name: 'Jean Dupont',
    pool_id: POOL_B,
    pool_name: 'Pool B',
    match_id: M2,
    role: 'arbitre_assesseur',
    status: 'confirmed',
  },
  {
    tournament_id: tournament.tournamentId,
    event_id: tournament.eventId,
    person_id: GP_MARIE,
    judge_name: 'Marie Martin',
    pool_id: POOL_A,
    pool_name: 'Pool A',
    match_id: null,
    role: 'arbitre_table',
    status: 'confirmed',
  },
];

export const fighterRows = [
  {
    registration_id: REG_ADA,
    person_id: uuid(41),
    display_name: 'Ada Lovelace',
    club_name: 'Alpha',
    status: 'registered',
  },
  {
    registration_id: REG_GRACE_H,
    person_id: uuid(42),
    display_name: 'Grace Hopper',
    club_name: 'Beta',
    status: 'registered',
  },
  {
    registration_id: REG_GRACE_M,
    person_id: uuid(43),
    display_name: 'Grace Murray',
    club_name: null,
    status: 'registered',
  },
];

export const poolBout = (matchId: string, red: string, blue: string, extra = {}) => ({
  tournament_id: tournament.tournamentId,
  match_id: matchId,
  phase_type: 'pool',
  pool_id: POOL_A,
  pool_name: 'Pool A',
  lice_name: 'Lice 1',
  lice_number: 1,
  red_registration_id: red,
  blue_registration_id: blue,
  red_name: red === REG_ADA ? 'Ada Lovelace' : 'Grace Hopper',
  blue_name: blue === REG_ADA ? 'Ada Lovelace' : 'Grace Hopper',
  red_score: 2,
  blue_score: 1,
  winner_registration_id: red,
  status: 'completed',
  match_number_label: null,
  ...extra,
});

/** Pool A's two bouts, Pool B's one, and a scheduled bout with no stored label and no code. */
export const namedBouts = () => [
  poolBout(M1, REG_ADA, REG_GRACE_H),
  poolBout(M2, REG_GRACE_H, REG_ADA, { pool_id: POOL_B, pool_name: 'Pool B', lice_number: 2 }),
  poolBout(M3, REG_ADA, REG_GRACE_H, { status: 'scheduled', match_number_label: null }),
];

/** Every tool, called with arguments the Tournament below answers with rows. */
export const EVERY_TOOL_CALL: Array<[string, Record<string, unknown>]> = [
  ['find_fighters', {}],
  ['get_fighter_stats', { fighter: 'Ada' }],
  ['find_matches', {}],
  ['get_pool_standings', {}],
  ['get_ring_status', {}],
  ['rank_fighters', { metric: 'wins', min_matches: 0 }],
  ['get_judge_stats', { judge: 'Jean' }],
  ['compare_clubs', { club_names: ['Alpha', 'Beta'] }],
  ['get_bracket_status', { weapon: 'longsword' }],
  ['get_tournament_summary', {}],
  ['estimate_pool_completion', {}],
  ['get_schedule_status', {}],
  ['find_lagging_pools', { threshold_minutes: 0 }],
];

/** What each view holds in a Tournament where every tool has rows to show. */
export function everyToolTables(): Record<string, unknown[]> {
  const bracketBout = {
    ...poolBout(M1, REG_ADA, REG_GRACE_H),
    phase_type: 'single_elim',
    pool_id: null,
    pool_name: null,
    bracket_round: 1,
    bracket_position: null,
  };
  return {
    vw_tournament_query_fighters: fighterRows,
    vw_tournament_query_matches: [...namedBouts(), bracketBout],
    vw_tournament_query_referees: refereeRows,
    vw_tournament_query_exchange_summary: [
      { tournament_id: tournament.tournamentId, match_id: M1, doubles: 1, afterblows: 0 },
    ],
    event_programme_blocks: [
      {
        event_id: tournament.eventId,
        label: 'Pools',
        start_time: '2026-11-26T09:00:00Z',
        end_time: '2026-11-26T12:00:00Z',
      },
    ],
  };
}

// A pool-standings read (by-pool) as the service answers it: UUID ids, and a rank order that the
// wins-then-points sort would reverse in Pool A (Grace leads with one win, Ada has two).
export function poolTables() {
  const row = (
    rank: number,
    id: string,
    name: string,
    wins: number,
    score: number,
    club = null as null | { id: string; name: string; abbreviation: string | null },
  ) => ({
    rank,
    registrationId: id,
    displayName: name,
    club,
    status: 'completed' as const,
    stats: { wins, score },
  });
  return {
    rulesetCode: 'TF_v1',
    rulesetVersion: '1.0.0',
    columns: [
      { key: 'wins', label: 'Wins', type: 'number' },
      { key: 'score', label: 'Score', type: 'number' },
    ],
    pools: [
      {
        poolId: POOL_A,
        poolName: 'Pool A',
        status: 'completed' as const,
        rows: [
          row(1, REG_GRACE_H, 'Grace Hopper', 1, 9, {
            id: uuid(51),
            name: 'Alpha Club',
            abbreviation: 'ALP',
          }),
          row(2, REG_ADA, 'Ada Lovelace', 2, 5),
        ],
      },
      {
        poolId: POOL_B,
        poolName: 'Pool B',
        status: 'in_progress' as const,
        rows: [row(1, REG_LONELY, '', 0, 0)],
      },
    ],
  };
}
