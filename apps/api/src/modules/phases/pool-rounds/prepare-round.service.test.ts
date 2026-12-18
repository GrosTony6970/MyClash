/**
 * Prepare pool round 2 (`prepare-round.service.ts`; S2 part 2, Task 10). Marie's Tournament has 40
 * Fighters in round 1's Pools 1 to 4; 24 go on.
 */
import { BadRequestException, ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { mockSupabase, selectsFor, type SupabaseRow } from '../../../common/testing/supabase-chain';
import { PrepareRoundService } from './prepare-round.service';
import type { RoundWrites } from './plan-round-writes';

const T = 't-1';
const TWO = { poolRounds: 2, cuts: [{ goOn: 24, by: 'overall' }], ranking: 'last-round' };
const FORTY = Array.from({ length: 40 }, (_, i) => ({
  id: `r-${String(i).padStart(2, '0')}`,
  tournament_id: T,
  status: 'registered',
}));
const ROUND_1 = {
  id: 'r1',
  tournament_id: T,
  type: 'pool',
  round: 1,
  drawn_at: null,
  config_json: {},
};
const round1Pools = [1, 2, 3, 4].map((n) => ({
  id: `pool-${n}`,
  phase_id: 'r1',
  sort_order: n - 1,
}));

/** Lyon's relay: 8 teams, the eighth out since round 1 (ruling 1427). */
const EIGHT_TEAMS = Array.from({ length: 8 }, (_, i) => ({
  id: `team-${i + 1}`,
  tournament_id: T,
  seed: i + 1,
  created_at: '2026-12-18T09:00:00Z',
  out_status: i === 7 ? 'withdrawn' : null,
}));

function world(
  over: {
    phases?: SupabaseRow[];
    pools?: SupabaseRow[];
    format?: unknown;
    answers?: string[];
    kind?: 'individual' | 'team';
  } = {},
) {
  const prepared: unknown[] = [];
  const written: RoundWrites[] = [];
  const answers = [...(over.answers ?? ['done'])];
  const supabase = mockSupabase(
    {
      tournaments: {
        rows: [{ id: T, format_json: over.format ?? TWO, entrant_kind: over.kind ?? 'individual' }],
      },
      teams: { rows: EIGHT_TEAMS },
      phases: { rows: over.phases ?? [ROUND_1] },
      registrations: { rows: FORTY },
      pools: { rows: over.pools ?? round1Pools },
    },
    {
      // The stamp, and the restamp after a write of bouts (`restampAfterInsert`).
      stamp_match_rules: () => ({ data: 'copy-1', error: null }),
      prepare_pool_round: (args) => {
        prepared.push(args);
        return { data: { phaseId: 'r2', poolIds: [] }, error: null };
      },
      write_pool_round: (args) => {
        written.push(args['p_writes'] as RoundWrites);
        return { data: answers.shift() ?? 'done', error: null };
      },
    },
  );
  const service = new PrepareRoundService(supabase as never);
  vi.spyOn((service as unknown as { logger: { warn: () => void } }).logger, 'warn');
  return { service, prepared, written, supabase };
}

const codeOf = async (promise: Promise<unknown>) => {
  const error = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ConflictException);
  return ((error as ConflictException).getResponse() as { code: string }).code;
};

describe('prepare pool round 2 of a team Tournament', () => {
  it('sizes the round from the teams still in, not the Registrations', async () => {
    const everyone = {
      poolRounds: 2,
      cuts: [{ goOn: null, by: 'overall' }],
      ranking: 'last-round',
    };
    const { service, prepared, supabase } = world({ kind: 'team', format: everyone });
    expect(await service.prepareRound(T, 2, { poolCount: 1 })).toEqual({
      phaseId: 'r2',
      pools: 1,
      fighters: 7,
    });
    expect(selectsFor(supabase.from, 'tournaments')).toContain(
      'format_json, entrant_kind, events(organization_id)',
    );
    expect(selectsFor(supabase.from, 'teams')).toContain('id, seed, created_at');
    const [args] = prepared as Array<{ p_pools: Array<{ labels: string[] }> }>;
    // Seven teams in one Pool: 21 bouts.
    expect(args!.p_pools[0]!.labels).toHaveLength(21);
  });

  it('a Pool of fewer than 2 is refused in the words of teams', async () => {
    const everyone = {
      poolRounds: 2,
      cuts: [{ goOn: null, by: 'overall' }],
      ranking: 'last-round',
    };
    const { service } = world({ kind: 'team', format: everyone });
    const error = await service.prepareRound(T, 2, { poolCount: 4 }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toEqual({
      code: 'pool_size_below_two',
      message: '7 teams in 4 Pools leaves a Pool with fewer than 2: no bout.',
    });
  });
});

describe('prepare pool round 2', () => {
  it('24 go on, 4 Pools: Pools 5 to 8 of 6, 60 bouts with nobody in them', async () => {
    const { service, prepared } = world();
    expect(await service.prepareRound(T, 2, { poolCount: 4 })).toEqual({
      phaseId: 'r2',
      pools: 4,
      fighters: 24,
    });
    const [args] = prepared as Array<{
      p_round: number;
      p_match_rules: string;
      p_pools: Array<{ name: string; sort_order: number; labels: string[] }>;
    }>;
    expect(args!.p_round).toBe(2);
    expect(args!.p_match_rules).toBe('copy-1');
    expect(args!.p_pools.map((p) => [p.name, p.sort_order, p.labels.length])).toEqual([
      ['Pool 5', 4, 15],
      ['Pool 6', 5, 15],
      ['Pool 7', 6, 15],
      ['Pool 8', 7, 15],
    ]);
    expect(args!.p_pools[0]!.labels[0]).toBe('L1-P5-M01');
  });

  it('a round prepared already: another number of Pools is one write, the round kept', async () => {
    const round2 = { ...ROUND_1, id: 'r2', round: 2 };
    const prepared = [5, 6, 7, 8].map((n) => ({
      id: `pool-${n}`,
      phase_id: 'r2',
      sort_order: n - 1,
    }));
    const { service, written } = world({
      phases: [ROUND_1, round2],
      pools: [...round1Pools, ...prepared].map((p) => ({
        ...p,
        name: `Pool ${p.sort_order + 1}`,
        matches: [],
      })),
    });
    await service.prepareRound(T, 2, { poolCount: 3 });
    expect(written).toHaveLength(1);
    expect(written[0]!.removePools).toEqual(['pool-8']);
    expect(written[0]!.pools.map((p) => p.poolId)).toEqual(['pool-5', 'pool-6', 'pool-7']);
  });

  it('a plan that met a change is made again; three in a row is a 409', async () => {
    const round2 = { ...ROUND_1, id: 'r2', round: 2 };
    const pools = [{ id: 'pool-5', phase_id: 'r2', sort_order: 4, name: 'Pool 5', matches: [] }];
    const again = world({ phases: [ROUND_1, round2], pools, answers: ['stale', 'done'] });
    await again.service.prepareRound(T, 2, { poolCount: 1 });
    expect(again.written).toHaveLength(2);
    const never = world({ phases: [ROUND_1, round2], pools, answers: ['stale', 'stale', 'stale'] });
    expect(await codeOf(never.service.prepareRound(T, 2, { poolCount: 1 }))).toBe(
      'round_changed_meanwhile',
    );
  });

  // S2 part 3: after round 1, 8 go Upper, 8 go Lower (40 still in, the rest go home).
  const TIERED = {
    poolRounds: 2,
    cuts: [{ goOn: 8, by: 'overall', tiers: { lower: 8, back: { way: 'places' } } }],
    ranking: 'last-round',
  };

  it('prepares 2 Upper and 2 Lower Pools, numbered on after round 1', async () => {
    const { service, prepared } = world({ format: TIERED });
    expect(await service.prepareRound(T, 2, { poolCount: 2, lower: { poolCount: 2 } })).toEqual({
      phaseId: 'r2',
      pools: 4,
      fighters: 16,
    });
    const [args] = prepared as Array<{
      p_pools: Array<{ name: string; sort_order: number; labels: string[]; tier: string }>;
    }>;
    expect(args!.p_pools.map((p) => [p.name, p.tier, p.labels.length])).toEqual([
      ['Pool 5', 'upper', 6],
      ['Pool 6', 'upper', 6],
      ['Pool 7', 'lower', 6],
      ['Pool 8', 'lower', 6],
    ]);
  });

  it('an Upper level of one Pool (decision 29)', async () => {
    const { service, prepared } = world({ format: TIERED });
    await service.prepareRound(T, 2, { poolCount: 1, lower: { poolCount: 2 } });
    const [args] = prepared as Array<{ p_pools: Array<{ tier: string }> }>;
    expect(args!.p_pools.map((p) => p.tier)).toEqual(['upper', 'lower', 'lower']);
  });

  it('refuses Lower Pools for a round without levels (400 round_has_no_tiers)', async () => {
    const error = await world()
      .service.prepareRound(T, 2, { poolCount: 4, lower: { poolCount: 2 } })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toMatchObject({
      code: 'round_has_no_tiers',
    });
  });

  it('refuses a round with no round before it, a round the format lacks, and a drawn round', async () => {
    expect(await codeOf(world({ phases: [] }).service.prepareRound(T, 2, {}))).toBe(
      'round_before_missing',
    );
    expect(await codeOf(world().service.prepareRound(T, 3, {}))).toBe('round_not_in_format');
    const drawn = { ...ROUND_1, id: 'r2', round: 2, drawn_at: '2026-12-19T13:00:00Z' };
    expect(await codeOf(world({ phases: [ROUND_1, drawn] }).service.prepareRound(T, 2, {}))).toBe(
      'round_already_drawn',
    );
  });
});
