/**
 * Draw pool round 2 (`draw-round.service.ts`; S2 part 2, Task 11). Round 1 is over: Ann, Ben, Cleo
 * and Dan, best first, in Pool 1. The format sends 2 on, into round 2's prepared Pool 2.
 */
import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { mockSupabase, type SupabaseRow } from '../../../common/testing/supabase-chain';
import type { RankingAfter } from '../../pool-standings/pool-rounds.service';
import { oneRoundAfter } from '../ranking-after.fixtures';
import { DrawRoundService } from './draw-round.service';
import type { RoundWrites } from './plan-round-writes';
import {
  seatWordsOf,
  tellRoundDrawnLater,
} from '../../notifications/event-handlers/pool-round-notice';

// The message at the draw is `pool-round-notice.test.ts`'s: here, what the draw hands it.
const SEATED = new Map([['ann', { pool: 'Pool 2', piste: null, at: null }]]);
vi.mock('../../notifications/event-handlers/pool-round-notice', () => ({
  seatWordsOf: vi.fn(async () => SEATED),
  tellRoundDrawnLater: vi.fn(),
}));

const T = 't-1';
const FIELD = ['ann', 'ben', 'cleo', 'dan'];
const format = (goOn: number, tiers: { lower: number | null } | null = null) => ({
  poolRounds: 2,
  cuts: [{ goOn, by: 'overall', tiers: tiers && { ...tiers, back: { way: 'places' } } }],
  ranking: 'last-round',
});
const DRAWN_AT = '2026-12-19T13:00:00Z';
const ASK = { how: 'balanced' as const, keepMetApart: true, keepClubsApart: false };

interface World {
  goOn?: number;
  roundOver?: boolean;
  level?: boolean;
  round2?: { drawn_at: string | null } | null;
  answers?: string[];
  out?: string[];
  /** Round 2 prepared as two Pools, Pool 2 and Pool 3, each one bout with nobody. */
  twoPrepared?: boolean;
  /** S2 part 3: the cut after round 1 has levels, its Lower number (null: everyone else). */
  tiers?: { lower: number | null };
  /** Round 2's prepared Pools instead of Pool 2 (and Pool 3). */
  prepared?: SupabaseRow[];
  /** Those level with the one above them in the ranking after round 1. */
  levels?: string[];
}

/** A prepared Pool of round 2: one bout with nobody, its level. */
const preparedPool = (n: number, tier: string | null) => ({
  id: `pool-${n}`,
  phase_id: 'r2',
  sort_order: n - 1,
  name: `Pool ${n}`,
  tier,
  matches: [{ id: `b${n}`, match_number_label: `L1-P${n}-M1` }],
});

const pool3 = (w: World) =>
  w.twoPrepared
    ? [
        {
          id: 'pool-3',
          phase_id: 'r2',
          sort_order: 2,
          name: 'Pool 3',
          matches: [{ id: 'b2', match_number_label: 'L1-P3-M1' }],
        },
      ]
    : [];

/** The Tournament, its format as `w` asks. */
const tournamentRow = (w: World) => ({
  id: T,
  format_json: format(w.goOn ?? 2, w.tiers ?? null),
  entrant_kind: 'individual',
  events: { organization_id: 'org-1' },
});

/** Round 1 (Pool 1, Ann v Ben fought) and round 2 as `w` asks, its Pool 2 one bout with nobody. */
function tables(w: World): Record<string, { rows: SupabaseRow[] }> {
  const round2 = w.round2 === undefined ? { drawn_at: null } : w.round2;
  const out = w.out ?? [];
  return {
    tournaments: { rows: [tournamentRow(w)] },
    phases: {
      rows: [
        { id: 'r1', tournament_id: T, type: 'pool', round: 1, drawn_at: null, config_json: {} },
        ...(round2
          ? [{ id: 'r2', tournament_id: T, type: 'pool', round: 2, config_json: {}, ...round2 }]
          : []),
      ],
    },
    registrations: {
      rows: FIELD.map((id) => ({
        id,
        tournament_id: T,
        status: out.includes(id) ? 'withdrawn' : 'registered',
        out_since: out.includes(id) ? DRAWN_AT : null,
        persons: { club_id: null },
      })),
    },
    pools: {
      rows: [
        { id: 'pool-1', phase_id: 'r1', sort_order: 0, name: 'Pool 1', matches: [] },
        ...(w.prepared ?? [
          {
            id: 'pool-2',
            phase_id: 'r2',
            sort_order: 1,
            name: 'Pool 2',
            matches: [{ id: 'b1', match_number_label: 'L1-P2-M1' }],
          },
          ...pool3(w),
        ]),
      ],
    },
    matches: {
      rows: [
        { id: 'm1', phase_id: 'r1', red_registration_id: 'ann', blue_registration_id: 'ben' },
        { id: 'b1', phase_id: 'r2', status: 'scheduled' },
      ],
    },
    audit_log: { rows: [] },
  };
}

/** The ranking after round 1, Ben and Cleo level when `w.level`. */
function rankingOf(w: World): RankingAfter {
  const after = oneRoundAfter(FIELD, [{ poolId: 'pool-1', ids: FIELD }]);
  return {
    ...after,
    roundOver: w.roundOver ?? true,
    rows: after.rows.map((row) => ({
      ...row,
      levelWithAbove:
        (Boolean(w.level) && row.entrantId === 'cleo') || (w.levels ?? []).includes(row.entrantId),
    })),
  };
}

function world(w: World = {}) {
  const writes: Array<{
    writes: RoundWrites;
    draw: Record<string, unknown> | null;
    seen: unknown;
  }> = [];
  const answers = [...(w.answers ?? ['done'])];
  const supabase = mockSupabase(tables(w), {
    stamp_match_rules: () => ({ data: 'copy-1', error: null }),
    write_pool_round: (args) => {
      writes.push({
        writes: args['p_writes'] as RoundWrites,
        draw: args['p_draw'] as Record<string, unknown> | null,
        seen: args['p_seen_drawn_at'],
      });
      return { data: answers.shift() ?? 'done', error: null };
    },
  });
  const ranking = rankingOf(w);
  const prepare = { prepareRound: vi.fn(async () => ({ phaseId: 'r2', pools: 1, fighters: 2 })) };
  const frozen = {
    pendingEditsOf: vi.fn(async () => [{ id: 'req-1', requested_by_user_id: 'u-9' }]),
    recordDeletedWithBouts: vi.fn(async () => undefined),
  };
  const service = new DrawRoundService(
    supabase as never,
    { rankingAfter: vi.fn(async () => ranking) } as never,
    prepare as never,
    { assertOrgRole: vi.fn(async () => undefined) } as never,
    frozen as never,
    { sendImmediateBulk: vi.fn() } as never,
  );
  return { service, writes, prepare, frozen, supabase };
}

const codeOf = async (promise: Promise<unknown>) => {
  const error = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ConflictException);
  return (error as ConflictException).getResponse() as { code: string; ties?: unknown };
};

describe('the draw of round 2', () => {
  it('writes the two who go on into Pool 2, in one write, and stores the draw', async () => {
    const { service, writes } = world();
    // Ruling 76: the warning at the draw rides in the answer; no programme here, so none.
    expect(await service.drawRound(T, 2, ASK, 'u-1')).toMatchObject({
      fighters: 2,
      round: 2,
      overBlock: null,
    });
    expect(writes).toHaveLength(1);
    const { writes: plan, draw, seen } = writes[0]!;
    expect(plan.pools[0]!.members!.sort()).toEqual(['ann', 'ben']);
    expect(plan.pools[0]!.bouts).toEqual([
      expect.objectContaining({ boutId: 'b1', label: 'L1-P2-M1' }),
    ]);
    expect(draw).toMatchObject({ how: 'balanced', field: ['ann', 'ben'], tiePicks: [] });
    expect(seen).toBeNull();
  });

  it('a field too small for the Pools prepared: fewer Pools, every Fighter seated', async () => {
    // Two Pools prepared, three go on: Pools of 2 and 1 would leave the third with no bout.
    const { service, writes } = world({ goOn: 3, twoPrepared: true });
    await service.drawRound(T, 2, ASK, 'u-1');
    const { writes: plan } = writes[0]!;
    expect(plan.pools.map((pool) => pool.members!.length)).toEqual([3]);
    expect(plan.removePools).toEqual(['pool-3']);
  });

  it('Ann and Ben met in round 1: the draw counts the repeated bout, never refuses it', async () => {
    const { service, writes } = world();
    expect((await service.drawRound(T, 2, ASK, 'u-1')).repeatedBouts).toBe(1);
    expect(writes[0]!.draw).toMatchObject({ repeatedBouts: 1 });
  });

  it('round 1 not over: 409 round_not_over, and nothing written', async () => {
    const { service, writes } = world({ roundOver: false });
    expect((await codeOf(service.drawRound(T, 2, ASK))).code).toBe('round_not_over');
    expect(writes).toEqual([]);
  });

  it('a tie at the cut waits for the pick, naming its Fighters; the pick decides', async () => {
    const waiting = await codeOf(world({ level: true }).service.drawRound(T, 2, ASK));
    expect(waiting.code).toBe('tie_at_cut');
    expect(waiting.ties).toEqual([
      expect.objectContaining({ places: 1, entrantIds: ['ben', 'cleo'], names: ['ben', 'cleo'] }),
    ]);
    const { service, writes } = world({ level: true });
    await service.drawRound(T, 2, { ...ASK, tiePicks: [['cleo']] });
    expect(writes[0]!.draw).toMatchObject({ field: ['ann', 'cleo'], tiePicks: [['cleo']] });
  });

  it('a pick that no longer fits: 409 tie_pick_stale', async () => {
    expect(
      (await codeOf(world().service.drawRound(T, 2, { ...ASK, tiePicks: [['dan']] }))).code,
    ).toBe('tie_pick_stale');
  });

  it('fewer still in than the places: everyone still in, no missing place named', async () => {
    // 3 go on, Dan withdrew: Ann, Ben and Cleo, in one Pool of 3.
    const { service, writes } = world({ goOn: 4, out: ['dan'] });
    expect((await service.drawRound(T, 2, ASK)).fighters).toBe(3);
    expect(writes[0]!.writes.pools[0]!.members!.sort()).toEqual(['ann', 'ben', 'cleo']);
  });

  it('nothing prepared: it prepares first, then draws', async () => {
    const { service, prepare } = world({ round2: null });
    await service.drawRound(T, 2, { ...ASK, poolCount: 1 }).catch(() => undefined);
    expect(prepare.prepareRound).toHaveBeenCalledWith(
      T,
      2,
      expect.objectContaining({ poolCount: 1 }),
    );
  });

  it('a round drawn already: 409, and a new draw names the drawn_at it read', async () => {
    const drawn = { round2: { drawn_at: DRAWN_AT } };
    expect((await codeOf(world(drawn).service.drawRound(T, 2, ASK))).code).toBe(
      'round_already_drawn',
    );
    expect(
      (await codeOf(world().service.drawRound(T, 2, { ...ASK, again: { drawnAt: DRAWN_AT } })))
        .code,
    ).toBe('round_not_drawn');
    const { service, writes } = world(drawn);
    await service.drawRound(T, 2, { ...ASK, again: { drawnAt: DRAWN_AT } }, 'u-1');
    expect(writes[0]!.seen).toBe(DRAWN_AT);
  });

  it('each answer of the write is its 409; a stale plan is made again, three times at most', async () => {
    const code = async (answers: string[]) =>
      (await codeOf(world({ answers }).service.drawRound(T, 2, ASK))).code;
    expect(await code(['already_drawn'])).toBe('round_already_drawn');
    expect(await code(['not_over'])).toBe('round_not_over');
    expect(await code(['count_changed'])).toBe('scored_bouts_would_be_discarded');
    expect(await code(['stale', 'stale', 'stale'])).toBe('round_changed_meanwhile');
    const again = world({ answers: ['stale', 'done'] });
    await again.service.drawRound(T, 2, ASK);
    expect(again.writes).toHaveLength(2);
  });

  it('a new draw tells the authors of the requests its bouts took, only once it is done', async () => {
    const drawn = { round2: { drawn_at: DRAWN_AT } };
    const refused = world({ ...drawn, answers: ['count_changed'] });
    await refused.service
      .drawRound(T, 2, { ...ASK, again: { drawnAt: DRAWN_AT } })
      .catch(() => undefined);
    expect(refused.frozen.recordDeletedWithBouts).not.toHaveBeenCalled();
    const done = world(drawn);
    await done.service.drawRound(T, 2, { ...ASK, again: { drawnAt: DRAWN_AT } }, 'u-1');
    expect(done.frozen.pendingEditsOf).toHaveBeenCalledWith(['b1']);
    expect(done.frozen.recordDeletedWithBouts).toHaveBeenCalledWith(
      [{ id: 'req-1', requested_by_user_id: 'u-9' }],
      'u-1',
    );
  });

  it('each Fighter is told once the round is drawn: anew after a new draw, nothing after a refusal', async () => {
    const told = vi.mocked(tellRoundDrawnLater);
    told.mockClear();
    await world().service.drawRound(T, 2, ASK, 'u-1');
    expect(told.mock.calls.map(([, phase, before]) => [phase, before])).toEqual([['r2', null]]);
    expect(seatWordsOf).not.toHaveBeenCalled();

    told.mockClear();
    const drawn = { round2: { drawn_at: DRAWN_AT } };
    await world(drawn).service.drawRound(T, 2, { ...ASK, again: { drawnAt: DRAWN_AT } }, 'u-1');
    // Who sat where before the new draw: only those it moves are told again.
    expect(vi.mocked(seatWordsOf).mock.calls.map(([, phase]) => phase)).toEqual(['r2']);
    expect(told.mock.calls.map(([, phase, before]) => [phase, before])).toEqual([['r2', SEATED]]);

    told.mockClear();
    await world({ answers: ['already_drawn'] })
      .service.drawRound(T, 2, ASK)
      .catch(() => undefined);
    expect(told).not.toHaveBeenCalled();
  });
});

/**
 * S2 part 3, Task 7: after round 1, 2 go Upper (Ann, Ben), the others Lower (Cleo, Dan). Round 2 is
 * prepared as Pool 2 Upper and Pool 3 Lower.
 */
describe('a round with levels', () => {
  const TIERED: World = {
    tiers: { lower: null },
    prepared: [preparedPool(2, 'upper'), preparedPool(3, 'lower')],
  };

  it('draws each level into its own Pools, and stores who went where', async () => {
    const { service, writes } = world(TIERED);
    await service.drawRound(T, 2, ASK, 'u-1');
    const { writes: plan, draw } = writes[0]!;
    expect(plan.pools.map((pool) => [pool.poolId, pool.tier, [...pool.members!].sort()])).toEqual([
      ['pool-2', 'upper', ['ann', 'ben']],
      ['pool-3', 'lower', ['cleo', 'dan']],
    ]);
    expect(draw).toMatchObject({ tiers: { upper: ['ann', 'ben'], lower: ['cleo', 'dan'] } });
  });

  it('a prepared round without Lower Pools: 409 round_tiers_not_prepared, nothing written', async () => {
    const { service, writes } = world({ ...TIERED, prepared: [preparedPool(2, null)] });
    expect((await codeOf(service.drawRound(T, 2, ASK))).code).toBe('round_tiers_not_prepared');
    expect(writes).toEqual([]);
  });

  it('1 Lower Fighter left: no Pool of one; she is in the draw record', async () => {
    const { service, writes } = world({ ...TIERED, out: ['dan'] });
    await service.drawRound(T, 2, ASK, 'u-1');
    expect(writes[0]!.writes.removePools).toEqual(['pool-3']);
    expect(writes[0]!.draw).toMatchObject({ tiers: { upper: ['ann', 'ben'], lower: ['cleo'] } });
  });

  it('0 Lower Fighters: the Upper Pools only, the Lower Pool goes', async () => {
    const { service, writes } = world({ ...TIERED, out: ['cleo', 'dan'] });
    await service.drawRound(T, 2, ASK, 'u-1');
    expect(writes[0]!.writes.pools.map((pool) => pool.poolId)).toEqual(['pool-2']);
    expect(writes[0]!.writes.removePools).toEqual(['pool-3']);
  });

  it('the Upper tie, then the Lower tie, then the draw', async () => {
    // Ben, Cleo and Dan level: Upper takes one of Ben and Cleo, Lower one of those left.
    const w = { ...TIERED, tiers: { lower: 1 }, levels: ['cleo', 'dan'] };
    const first = await codeOf(world(w).service.drawRound(T, 2, ASK));
    expect(first).toMatchObject({ code: 'tie_at_cut' });
    expect(first.ties).toMatchObject([
      { into: 'upper', part: 0, places: 1, names: ['ben', 'cleo', 'dan'] },
    ]);
    const second = await codeOf(world(w).service.drawRound(T, 2, { ...ASK, tiePicks: [['cleo']] }));
    expect(second.ties).toMatchObject([{ into: 'lower', part: 1, names: ['ben', 'dan'] }]);
    const { service, writes } = world(w);
    await service.drawRound(T, 2, { ...ASK, tiePicks: [['cleo'], ['dan']] });
    expect(writes[0]!.draw).toMatchObject({
      tiers: { upper: ['ann', 'cleo'], lower: ['dan'] },
      tiePicks: [['cleo'], ['dan']],
    });
  });

  it('Upper drawn into fewer Pools than prepared: the Lower Pool keeps its bout', async () => {
    const prepared = [preparedPool(2, 'upper'), preparedPool(3, 'upper'), preparedPool(4, 'lower')];
    const { service, writes } = world({ ...TIERED, prepared });
    await service.drawRound(T, 2, ASK, 'u-1');
    const plan = writes[0]!.writes;
    expect(plan.removePools).toEqual(['pool-3']);
    const lower = plan.pools.find((pool) => pool.tier === 'lower')!;
    expect([lower.poolId, lower.name, lower.bouts[0]!.boutId]).toEqual(['pool-4', 'Pool 3', 'b4']);
  });
});
