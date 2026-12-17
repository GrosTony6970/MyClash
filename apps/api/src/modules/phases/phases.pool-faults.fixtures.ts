import { vi } from 'vitest';
import {
  mockSupabase,
  type ChainResult,
  type SupabaseRow,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { PhasesService } from './phases.service';
import { withStampedRules } from './match-rules.fixtures';

/**
 * Longsword (t-1) has one Pool phase with two Pools: Ada and Ben sit in Pool 1, Cleo and Dan in
 * Pool 2. Nothing is fought yet. Shared by the two files of the Pool doors' faults.
 */

export const T = 't-1';
const TF = { ruleset_code: 'TF_v1', ruleset_version: '1.1.0' };
/** A statement timeout, as PostgREST answers it. */
export const TIMEOUT: ChainResult = {
  data: null,
  error: { code: '57014', message: 'canceling statement due to statement timeout' },
};
/** A fetch that failed: supabase-js answers it with no code. */
export const NO_ANSWER: ChainResult = { data: null, error: { message: 'fetch failed' } };
export const NO_ROWS: ChainResult = { data: [], error: null };
/** The Pool bouts' table: what the database stamps a new bout with. */
export const MADE_AT = '2026-06-01T10:00:00.000001+00:00';
export const boutsTable = (rows: SupabaseRow[] = []): TableSeed => ({
  rows,
  returning: { created_at: MADE_AT },
});

export const pool = (id: 'pool-1' | 'pool-2'): SupabaseRow => ({
  id,
  name: id === 'pool-1' ? 'Pool 1' : 'Pool 2',
  phase_id: 'phase-1',
  sort_order: id === 'pool-1' ? 0 : 1,
  phases: {
    id: 'phase-1',
    tournament_id: T,
    tournaments: {
      event_id: 'event-1',
      weapon: null,
      entrant_kind: 'individual',
      events: { organization_id: 'org-1' },
    },
  },
});
export const seat = (registrationId: string, seed: number, poolId: string): SupabaseRow => ({
  id: `pm-${registrationId}`,
  pool_id: poolId,
  registration_id: registrationId,
  team_id: null,
  seed,
  pools: { phase_id: 'phase-1', phases: { tournament_id: T } },
});
export const SEATS = [
  seat('reg-ada', 1, 'pool-1'),
  seat('reg-ben', 2, 'pool-1'),
  seat('reg-cleo', 1, 'pool-2'),
  seat('reg-dan', 2, 'pool-2'),
];

/** `completion`: the Tournament auto-finish a Pool delete asks (S4); none by default. */
export function makeService(seed: Record<string, TableSeed>, completion?: unknown) {
  const supabase = mockSupabase(
    ...withStampedRules({
      pools: { rows: [pool('pool-1'), pool('pool-2')] },
      phases: { rows: [{ id: 'phase-1', tournament_id: T, type: 'pool', tournaments: TF }] },
      tournaments: {
        rows: [
          {
            id: T,
            ...TF,
            event_id: 'event-1',
            weapon: null,
            events: { organization_id: 'org-1' },
          },
        ],
      },
      matches: boutsTable(),
      registrations: {
        rows: ['reg-ada', 'reg-ben', 'reg-cleo', 'reg-dan', 'reg-eve'].map((id) => ({
          id,
          tournament_id: T,
          status: 'registered',
        })),
      },
      pool_members: { rows: SEATS },
      ...seed,
    }),
  );
  const service = new PhasesService(
    supabase as never,
    { placeMatches: vi.fn(() => Promise.resolve()) } as never,
    undefined,
    { assertOrgRole: vi.fn().mockResolvedValue(undefined) } as never,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    completion as never,
  );
  return { service, supabase };
}
