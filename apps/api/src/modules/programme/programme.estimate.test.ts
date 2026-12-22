import { describe, expect, it, vi } from 'vitest';
import type { ProgrammeBlock } from '@myclash/types';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import type { ProgrammeConfigDto } from './dto/programme.dto';
import { ProgrammeService } from './programme.service';

/**
 * S4, ruling 74: Marie presses Suggest on Friday, nothing drawn. Each Tournament gets its Pools,
 * Swiss and bracket blocks all the same, sized from its cap (or those registered, whichever is
 * larger). A part with bouts is read as before. One broken Tournament never fails the others.
 *
 * Two pistes, ten-minute bouts, no gap: a block lasts (its busiest piste's bouts) × 10 minutes.
 */
const EVENT = 'event-1';

const SINGLE = {
  start: 'pools',
  poolRounds: 1,
  cuts: [],
  ranking: 'last-round',
  ending: 'single_elim',
  poolSize: 6,
  bracketSize: null,
};
const tournament = (id: string, over: SupabaseRow = {}): SupabaseRow => ({
  id,
  event_id: EVENT,
  name: id === 't-1' ? 'Longsword' : 'Sabre',
  sort_order: id === 't-1' ? 0 : 1,
  status: 'published',
  max_participants: null,
  entrant_kind: 'individual',
  format_json: SINGLE,
  ...over,
});
const registered = (tournamentId: string, n: number) =>
  Array.from({ length: n }, (_, i) => ({
    tournament_id: tournamentId,
    person_id: `p${i}`,
    status: 'registered',
  }));
const bout = (id: string, poolId: string): SupabaseRow => ({
  id,
  red_registration_id: `${id}-red`,
  blue_registration_id: `${id}-blue`,
  red_team_id: null,
  blue_team_id: null,
  pool_id: poolId,
  match_number_label: id,
});

function world(over: Record<string, { rows: SupabaseRow[] } | { data: null; error: unknown }>) {
  return mockSupabase({
    lices: {
      rows: [
        { id: 'l1', event_id: EVENT },
        { id: 'l2', event_id: EVENT },
      ],
    },
    tournaments: { rows: [tournament('t-1')] },
    registrations: { rows: [] },
    phases: { rows: [] },
    pools: { rows: [] },
    matches: { rows: [] },
    bracket_slots: { rows: [] },
    swiss_entrants: { rows: [] },
    ...over,
  });
}

async function suggest(supabase: ReturnType<typeof world>, over: Partial<ProgrammeConfigDto> = {}) {
  const programme = new ProgrammeService(
    supabase as never,
    { assertOrgRole: vi.fn().mockResolvedValue(undefined) } as never,
    {} as never,
  );
  vi.spyOn(
    programme as unknown as { assertWriter: () => Promise<void> },
    'assertWriter',
  ).mockResolvedValue(undefined);
  return programme.suggest(
    EVENT,
    {
      dayStartTime: '08:00',
      dayEndTime: '23:00',
      middayBreakStart: '23:30',
      middayBreakMinutes: 0,
      poolMatchDurationMinutes: 10,
      eliminationMatchDurationMinutes: 10,
      finalsMatchDurationMinutes: 10,
      swissMatchDurationMinutes: 10,
      matchGapSeconds: 0,
      minRestMinutes: 0,
      tournaments: [],
      breakBetweenSessionsMinutes: 0,
      refereeMeetingDurationMinutes: 0,
      arrivalAndGearCheckMinutes: 0,
      ...over,
    },
    'user-1',
  );
}

const minutes = (b: ProgrammeBlock) => {
  const at = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  return at(b.endTime) - at(b.startTime);
};
/** The competition blocks: phase, round, minutes. */
const parts = (blocks: ProgrammeBlock[]) =>
  blocks
    .filter((b) => b.blockType === 'competition')
    .map((b) => [b.competitionId, b.competitionPhase, b.competitionRound, minutes(b)]);

describe('Suggest before the draw (ruling 74)', () => {
  it('nothing drawn, a cap of 12, Pools of 6: its Pools, bracket and Finals blocks', async () => {
    const supabase = world({
      tournaments: { rows: [tournament('t-1', { max_participants: 12 })] },
    });

    const { blocks, tournamentWarnings } = await suggest(supabase);

    // 2 Pools of 15 bouts, one a piste: 150. Bracket of 12: 11 + bronze, the final round (2) apart:
    // 10 bouts on 2 pistes, 50; the Finals, 2 bouts, 10.
    expect(parts(blocks)).toEqual([
      ['t-1', 'pool', 1, 150],
      ['t-1', 'bracket', 1, 50],
      ['t-1', 'finals', 1, 10],
    ]);
    expect(tournamentWarnings).toEqual([]);
  });

  it("a Pools bar holds each Pool's mid-Pool rest, as Generate lays it (C3)", async () => {
    const supabase = world({
      tournaments: { rows: [tournament('t-1', { max_participants: 12 })] },
    });

    const { blocks } = await suggest(supabase, { minRestMinutes: 10 });

    // 2 Pools of 15 bouts, one a piste: 150, and the rest each Pool takes in its middle: 160.
    expect(parts(blocks)[0]).toEqual(['t-1', 'pool', 1, 160]);

    // The Tournament's own rest wins over the Event's.
    const own = await suggest(supabase, {
      minRestMinutes: 10,
      tournaments: [{ tournamentId: 't-1', minRestMinutes: 20 }],
    });
    expect(parts(own.blocks)[0]).toEqual(['t-1', 'pool', 1, 170]);
  });

  it('no cap: those registered', async () => {
    const supabase = world({ registrations: { rows: registered('t-1', 6) } });

    const { blocks } = await suggest(supabase);

    // 6 at Pools of 6: one Pool of 15 bouts on one piste. Bracket of 6: 5 + bronze, Finals 2.
    expect(parts(blocks)).toEqual([
      ['t-1', 'pool', 1, 150],
      ['t-1', 'bracket', 1, 20],
      ['t-1', 'finals', 1, 10],
    ]);
  });

  it('reads the Tournaments whole, and each one’s phases with their draw', async () => {
    const supabase = world({});

    await suggest(supabase);

    expect(selectsFor(supabase.from, 'tournaments')).toEqual([
      'id, name, status, max_participants, entrant_kind, format_json',
    ]);
    expect(selectsFor(supabase.from, 'phases')).toContain('id, type, round, config_json, drawn_at');
    expect(filtersFor(supabase.from, 'registrations', 'in')).toEqual([['tournament_id', ['t-1']]]);
  });

  it('a failed read of the Tournaments is a fault, never an empty Suggest', async () => {
    const supabase = world({ tournaments: { data: null, error: { code: '08006', message: 'x' } } });

    await expect(suggest(supabase)).rejects.toThrow();
  });
});

describe('Suggest pressed again after a draw', () => {
  // Two rounds, everyone goes on, Pools of 4. Cap 48, 10 registered.
  const TWO = {
    ...SINGLE,
    poolRounds: 2,
    cuts: [{ goOn: null, by: 'overall', tiers: null }],
    poolSize: 4,
    ending: 'none',
  };

  it('round 1 from its bouts; round 2 from the real field, never from the cap', async () => {
    const supabase = world({
      tournaments: { rows: [tournament('t-1', { max_participants: 48, format_json: TWO })] },
      registrations: { rows: registered('t-1', 10) },
      phases: {
        rows: [{ id: 'r1', tournament_id: 't-1', type: 'pool', round: 1, drawn_at: null }],
      },
      pools: { rows: [{ id: 'pool-1', phase_id: 'r1', sort_order: 0 }] },
      matches: { rows: [bout('a1', 'pool-1'), bout('a2', 'pool-1'), bout('a3', 'pool-1')] },
    });

    const { blocks } = await suggest(supabase);

    // Round 1: 3 bouts, 30. Round 2: 10 in Pools of 4 (4, 3, 3): 6 + 3 on one piste, 3 on the
    // other: 90. From the cap it would be 48 in 12 Pools: 360.
    expect(parts(blocks)).toEqual([
      ['t-1', 'pool', 1, 30],
      ['t-1', 'pool', 2, 90],
    ]);
  });

  it('a prepared round 2, not drawn: sized from its bouts; round 3 still from the planned field', async () => {
    const THREE = {
      ...TWO,
      poolRounds: 3,
      cuts: [
        { goOn: null, by: 'overall', tiers: null },
        { goOn: 4, by: 'overall', tiers: null },
      ],
    };
    const supabase = world({
      tournaments: { rows: [tournament('t-1', { format_json: THREE })] },
      registrations: { rows: registered('t-1', 10) },
      phases: {
        rows: [
          { id: 'r1', tournament_id: 't-1', type: 'pool', round: 1, drawn_at: null },
          { id: 'r2', tournament_id: 't-1', type: 'pool', round: 2, drawn_at: null },
        ],
      },
      pools: {
        rows: [
          { id: 'pool-1', phase_id: 'r1', sort_order: 0 },
          { id: 'pool-2', phase_id: 'r2', sort_order: 1 },
        ],
      },
      matches: { rows: [bout('a1', 'pool-1'), bout('b1', 'pool-2')] },
    });

    const { blocks } = await suggest(supabase);

    // Round 3: 4 go on, one Pool of 4: 6 bouts, 60.
    expect(parts(blocks)).toEqual([
      ['t-1', 'pool', 1, 10],
      ['t-1', 'pool', 2, 10],
      ['t-1', 'pool', 3, 60],
    ]);
  });
});

describe('Suggest says what it could not estimate', () => {
  it('a damaged format: no estimated block, a warning naming it; the others still suggested', async () => {
    const supabase = world({
      tournaments: {
        rows: [
          tournament('t-1', { format_json: { poolRounds: 7 }, max_participants: 12 }),
          tournament('t-2', { max_participants: 12 }),
        ],
      },
    });

    const { blocks, tournamentWarnings } = await suggest(supabase);

    expect(tournamentWarnings).toEqual([
      { code: 'format_damaged', tournamentId: 't-1', tournamentName: 'Longsword' },
    ]);
    expect(parts(blocks).map(([id]) => id)).toEqual(['t-2', 't-2', 't-2']);
  });

  // The review of "round 1": Suggest counted the rounds with bouts, the blocks read back the format.
  // A damaged format with two rounds drawn named round 1 "Pools, round 1" before the save, "Pools"
  // after. One count now: the format's (`poolRoundCountOf`), 1 when damaged.
  it('a damaged format: its Pools bars count the rounds as the saved blocks will', async () => {
    const supabase = world({
      tournaments: { rows: [tournament('t-1', { format_json: { poolRounds: 7 } })] },
      phases: {
        rows: [
          { id: 'r1', tournament_id: 't-1', type: 'pool', round: 1, drawn_at: null },
          { id: 'r2', tournament_id: 't-1', type: 'pool', round: 2, drawn_at: '2026-06-01' },
        ],
      },
      pools: {
        rows: [
          { id: 'pool-1', phase_id: 'r1', sort_order: 0 },
          { id: 'pool-2', phase_id: 'r2', sort_order: 1 },
        ],
      },
      matches: { rows: [bout('a1', 'pool-1'), bout('b1', 'pool-2')] },
    });

    const { blocks } = await suggest(supabase);

    const pools = blocks.filter((b) => b.competitionPhase === 'pool');
    expect(pools.map((b) => [b.competitionRound, b.competitionRounds])).toEqual([
      [1, 1],
      [2, 1],
    ]);
  });

  it('fewer than two registered, no cap, nothing drawn: no block, too_few_entrants', async () => {
    const supabase = world({ registrations: { rows: registered('t-1', 1) } });

    const { blocks, tournamentWarnings } = await suggest(supabase);

    expect(parts(blocks)).toEqual([]);
    expect(tournamentWarnings).toEqual([
      { code: 'too_few_entrants', tournamentId: 't-1', tournamentName: 'Longsword' },
    ]);
  });

  it('a completed Tournament: only its parts with bouts, nothing estimated', async () => {
    const supabase = world({
      tournaments: { rows: [tournament('t-1', { status: 'completed', max_participants: 12 })] },
      // Twelve registered: an estimate would add a bracket and its Finals.
      registrations: { rows: registered('t-1', 12) },
      phases: {
        rows: [{ id: 'r1', tournament_id: 't-1', type: 'pool', round: 1, drawn_at: null }],
      },
      pools: { rows: [{ id: 'pool-1', phase_id: 'r1', sort_order: 0 }] },
      matches: { rows: [bout('a1', 'pool-1')] },
    });

    const { blocks, tournamentWarnings } = await suggest(supabase);

    expect(parts(blocks)).toEqual([['t-1', 'pool', 1, 10]]);
    expect(tournamentWarnings).toEqual([]);
  });
});
