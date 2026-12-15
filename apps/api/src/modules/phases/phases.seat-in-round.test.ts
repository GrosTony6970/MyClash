import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  filtersFor,
  mockSupabase,
  scopedTo,
  selectsFor,
  writesTo,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import { PhasesService } from './phases.service';
import { withStampedRules } from './match-rules.fixtures';
import { boutsTable, T } from './phases.pool-faults.fixtures';

/**
 * Longsword has three pool rounds. Round 1: Ada and Ben sit in Pool 1, and have their bout. Round 2
 * is drawn: Ada and Ben went on, Ben sits in Pool 3, Ada has no seat yet. Round 3 is prepared: its
 * Pool 4 waits for the draw.
 */

const TF = { ruleset_code: 'TF_v1', ruleset_version: '1.1.0' };
const DRAWN_AT = '2026-06-01T12:00:00.000001+00:00';
const phase = (id: string, round: number, drawnAt: string | null, field: string[] = []) => ({
  id,
  tournament_id: T,
  type: 'pool',
  round,
  drawn_at: drawnAt,
  config_json: round > 1 ? { draw: { field } } : {},
  tournaments: TF,
});
const PHASES = [
  phase('phase-1', 1, null),
  phase('phase-2', 2, DRAWN_AT, ['reg-ada', 'reg-ben']),
  phase('phase-3', 3, null),
];
const pool = (id: string, phaseId: string, sortOrder: number): SupabaseRow => {
  const { round, drawn_at } = PHASES.find((row) => row.id === phaseId)!;
  return {
    id,
    name: `Pool ${sortOrder + 1}`,
    phase_id: phaseId,
    sort_order: sortOrder,
    phases: {
      id: phaseId,
      tournament_id: T,
      round,
      drawn_at,
      tournaments: {
        event_id: 'event-1',
        weapon: null,
        entrant_kind: 'individual',
        events: { organization_id: 'org-1' },
      },
    },
  };
};
const seat = (registrationId: string, seed: number, poolId: string, phaseId: string) => ({
  id: `pm-${registrationId}-${poolId}`,
  pool_id: poolId,
  registration_id: registrationId,
  team_id: null,
  seed,
  pools: { phase_id: phaseId, phases: { tournament_id: T } },
  // The double answers a filter through an embed by its dotted key.
  'pools.phases.tournament_id': T,
  'pools.phases.round': PHASES.find((row) => row.id === phaseId)!.round,
});
const ROUND_1_BOUT: SupabaseRow = {
  id: 'm-1',
  phase_id: 'phase-1',
  pool_id: 'pool-1',
  red_registration_id: 'reg-ada',
  blue_registration_id: 'reg-ben',
  status: 'completed',
};
const FIGHTERS = ['reg-ada', 'reg-ben', 'reg-cleo', 'reg-dan'];

function makeService() {
  const supabase = mockSupabase(
    ...withStampedRules({
      pools: {
        rows: [
          pool('pool-1', 'phase-1', 0),
          pool('pool-3', 'phase-2', 2),
          pool('pool-4', 'phase-3', 3),
        ],
      },
      phases: { rows: PHASES },
      tournaments: {
        rows: [
          { id: T, ...TF, event_id: 'event-1', weapon: null, events: { organization_id: 'org-1' } },
        ],
      },
      matches: boutsTable([ROUND_1_BOUT]),
      registrations: {
        rows: FIGHTERS.map((id) => ({
          id,
          tournament_id: T,
          status: 'registered',
          persons: { given_name: id, family_name: 'Fighter', clubs: null, global_persons: null },
        })),
      },
      pool_members: {
        rows: [
          seat('reg-ada', 1, 'pool-1', 'phase-1'),
          seat('reg-ben', 2, 'pool-1', 'phase-1'),
          seat('reg-ben', 1, 'pool-3', 'phase-2'),
        ],
      },
    }),
  );
  const service = new PhasesService(
    supabase as never,
    { placeMatches: vi.fn(() => Promise.resolve()) } as never,
    undefined,
    { assertOrgRole: vi.fn().mockResolvedValue(undefined) } as never,
  );
  // The ratings are `phases.team-seat-rating.test.ts`'s.
  vi.spyOn(
    service as unknown as { weightedRatingsForTournament: () => Promise<Map<string, number>> },
    'weightedRatingsForTournament',
  ).mockResolvedValue(new Map());
  return { service, supabase };
}

afterEach(() => vi.restoreAllMocks());

describe('a seat by hand stays inside its own pool round', () => {
  it('seats Ada in round 2: her seat and her bout of round 1 stay', async () => {
    const { service, supabase } = makeService();

    await expect(service.addPoolMember('pool-3', 'reg-ada', 'user-1')).resolves.toEqual({
      poolId: 'pool-3',
      registrationId: 'reg-ada',
      moved: true,
    });

    const seatWrites = writesTo(supabase, 'pool_members');
    expect(seatWrites.map((write) => [write.op, write.row])).toEqual([
      ['insert', { pool_id: 'pool-3', registration_id: 'reg-ada', seed: 2 }],
    ]);
    // Pool 3's bouts are made again; nothing of Pool 1 is written, so its fought bout stays.
    expect(
      writesTo(supabase, 'matches').map((write) => [write.op, scopedTo(write, 'pool_id')]),
    ).toEqual([['delete', 'pool-3']]);
  });

  it.each([
    ['a seat', (service: PhasesService) => service.addPoolMember('pool-4', 'reg-ada', 'user-1')],
    [
      'a Remove',
      (service: PhasesService) => service.removePoolMember('pool-4', 'reg-ada', 'user-1'),
    ],
  ])('a prepared round refuses %s, and nothing is written', async (_, edit) => {
    const { service, supabase } = makeService();

    await expect(edit(service)).rejects.toMatchObject({
      status: 409,
      response: { code: 'round_not_drawn' },
    });
    expect(supabase.writes).toEqual([]);
  });
});

describe('the Fighters with no seat, for one pool round', () => {
  it('round 1: those with no seat in round 1, as before', async () => {
    const { service, supabase } = makeService();

    const result = await service.listUnassignedFighters(T);

    expect(result.map((row) => row.registrationId)).toEqual(['reg-cleo', 'reg-dan']);
    expect(result[0]).not.toHaveProperty('wentOn');
    expect(selectsFor(supabase.from, 'pool_members')).toEqual([
      'registration_id, pools!inner(phase_id, phases!inner(tournament_id, round))',
    ]);
    expect(filtersFor(supabase.from, 'pool_members', 'eq')).toEqual([
      ['pools.phases.tournament_id', T],
      ['pools.phases.round', 1],
    ]);
    // Round 1 has no draw to read: the list makes the reads of before.
    expect(supabase.from).not.toHaveBeenCalledWith('phases');
  });

  it('round 2: Ada, who sits in round 1 and went on, and those who did not go on', async () => {
    const { service } = makeService();

    const result = await service.listUnassignedFighters(T, 2);

    expect(result.map((row) => [row.registrationId, row.wentOn])).toEqual([
      ['reg-ada', true],
      ['reg-cleo', false],
      ['reg-dan', false],
    ]);
  });
});
