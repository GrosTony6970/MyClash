/**
 * A reserve takes a seat of pool round 2 (`reserve.service.ts`; S2 part 2, Task 13). Round 1 ranked
 * Ann, Ben, Cleo and Dan, best first. Ann and Ben went on to Pool 5 of round 2. What the database
 * does with the seat (`replace_pool_seat`, 0316) is the cascade probe's
 * (`scripts/lib/pool-seat-reserve-probe.mjs`); here, what the API asks it and answers.
 */
import { ConflictException, Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  writesTo,
} from '../../../common/testing/supabase-chain';
import { oneRoundAfter } from '../ranking-after.fixtures';
import { ReserveService } from './reserve.service';
import {
  seatWordsOf,
  tellRoundDrawnLater,
} from '../../notifications/event-handlers/pool-round-notice';

// The message itself is `pool-round-notice.test.ts`'s: here, what the reserve hands it.
const SEATED = new Map([['ann', { pool: 'Pool 5', piste: 'Piste 1', at: null }]]);
vi.mock('../../notifications/event-handlers/pool-round-notice', () => ({
  seatWordsOf: vi.fn(async () => SEATED),
  tellRoundDrawnLater: vi.fn(),
}));

const T = 't-1';
const RANKED = ['ann', 'ben', 'cleo', 'dan'];

interface World {
  /** The Pool's round. */
  round?: number;
  /** Seated in round 2. */
  seated?: string[];
  /** Withdrawn. */
  out?: string[];
  /** `pool_seat_replace_refusal`'s answer. */
  held?: string | null;
  /** `replace_pool_seat`'s answer. */
  answer?: string;
  /** Ranked after round 1, but cut before it: under "score first" she may rank high. */
  cutEarlier?: string[];
  /** S2 part 3: the Fighters ranked after round 1, when not Ann to Dan. */
  ranked?: string[];
  /** The level of each seated Fighter's Pool (Upper in Pool 5, Lower in Pool 6). */
  tierOf?: Record<string, 'upper' | 'lower'>;
  /** `pool_seat_replace_refusal`'s answer for one Fighter. */
  heldFor?: Record<string, string>;
  /** `move_up_pool_seat`'s answer. */
  moveUpAnswer?: string;
  /** The ranking after the round before, made from the plain one (a round with levels). */
  after?: (plain: ReturnType<typeof rankingWith>) => unknown;
}

/** The ranking after round 1, those of `cutEarlier` cut before it. */
function rankingWith(cutEarlier: readonly string[], names: readonly string[] = RANKED) {
  const ranked = oneRoundAfter([...names], [{ poolId: 'pool-1', ids: [...names] }]);
  const rows = ranked.rows.map((row) =>
    cutEarlier.includes(row.entrantId) ? { ...row, lastRound: 0 } : row,
  );
  return { ...ranked, rows };
}

/** The tables of `w`: Pool 5, the seats of round 2 by level, the Registrations. */
function tablesOf(w: World) {
  const seated = w.seated ?? ['ann', 'ben'];
  const out = w.out ?? [];
  const tierOf = w.tierOf ?? {};
  return {
    pools: {
      rows: [
        {
          id: 'pool-5',
          phase_id: 'r2',
          tier: tierOf['ann'] ?? null,
          phases: { round: w.round ?? 2, tournament_id: T },
        },
      ],
    },
    pool_members: {
      rows: seated.map((id) => ({
        registration_id: id,
        pools: {
          phase_id: 'r2',
          tier: tierOf[id] ?? null,
          name: tierOf[id] === 'lower' ? 'Pool 6' : 'Pool 5',
        },
        'pools.phase_id': 'r2',
      })),
    },
    registrations: {
      rows: (w.ranked ?? RANKED).map((id) => ({
        id,
        tournament_id: T,
        status: out.includes(id) ? 'withdrawn' : 'registered',
        out_since: out.includes(id) ? '2026-12-19T12:00:00Z' : null,
      })),
    },
    matches: { rows: [] },
    audit_log: { rows: [] },
  };
}

function world(w: World = {}) {
  const names = w.ranked ?? RANKED;
  const rpcs: Array<[string, Record<string, unknown>]> = [];
  const answer = (name: string, data: unknown) => (args: Record<string, unknown>) => {
    rpcs.push([name, args]);
    return { data, error: null };
  };
  const supabase = mockSupabase(tablesOf(w), {
    stamp_match_rules: answer('stamp_match_rules', 'copy-1'),
    pool_seat_replace_refusal: (args) => {
      rpcs.push(['pool_seat_replace_refusal', args]);
      const held = w.heldFor?.[String(args['p_out'])] ?? w.held ?? null;
      return { data: held, error: null };
    },
    replace_pool_seat: answer('replace_pool_seat', w.answer ?? 'done'),
    move_up_pool_seat: answer('move_up_pool_seat', w.moveUpAnswer ?? 'done'),
  });
  const plain = rankingWith(w.cutEarlier ?? [], names);
  const after = w.after ? w.after(plain) : plain;
  const rankingAfter = vi.fn(async () => after);
  const service = new ReserveService(
    supabase as never,
    { rankingAfter } as never,
    { sendImmediateBulk: vi.fn() } as never,
  );
  return { service, supabase, rpcs, rankingAfter };
}

const conflictOf = async (promise: Promise<unknown>) => {
  const error = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ConflictException);
  return (error as ConflictException).getResponse() as { code: string };
};

afterEach(() => vi.restoreAllMocks());

describe("who would take Ann's seat of round 2", () => {
  it('the next of the ranking after round 1 who is still in and has no seat: Dan, Cleo is out', async () => {
    const { service, supabase, rpcs, rankingAfter } = world({ out: ['cleo'] });

    expect(await service.reserveOf('pool-5', 'ann')).toEqual({
      reserve: { entrantId: 'dan', name: 'dan', place: 4 },
      moveUp: null,
      why: 'ok',
    });
    expect(rankingAfter.mock.calls).toEqual([[T, 1]]);
    expect(rpcs).toEqual([['pool_seat_replace_refusal', { p_phase: 'r2', p_out: 'ann' }]]);
    expect(selectsFor(supabase.from, 'pools')).toEqual([
      'id, phase_id, tier, phases!inner(round, tournament_id)',
    ]);
    expect(selectsFor(supabase.from, 'pool_members')).toEqual([
      'registration_id, pools!inner(phase_id, tier, name)',
    ]);
    expect(filtersFor(supabase.from, 'pool_members', 'eq')).toEqual([['pools.phase_id', 'r2']]);
  });

  it.each(['round_over', 'started', 'forfeit_recorded'])(
    'a bout of hers %s: Replace waits, and the reserve is named',
    async (held) => {
      const { service } = world({ held });

      expect(await service.reserveOf('pool-5', 'ann')).toEqual({
        reserve: { entrantId: 'cleo', name: 'cleo', place: 3 },
        moveUp: null,
        why: held,
      });
    },
  );

  it('never one who did not fight the round before, as the draw would never pick her: Dan, not Cleo', async () => {
    const { service } = world({ cutEarlier: ['cleo'] });

    expect((await service.reserveOf('pool-5', 'ann')).reserve?.entrantId).toBe('dan');
  });

  it('nobody left: Cleo seated, Dan out', async () => {
    const { service } = world({ seated: ['ann', 'ben', 'cleo'], out: ['dan'] });

    expect(await service.reserveOf('pool-5', 'ann')).toEqual({
      reserve: null,
      moveUp: null,
      why: 'nobody_left',
    });
  });

  it('a Pool of round 1 has no reserve: 409', async () => {
    const { service, rpcs } = world({ round: 1 });

    expect(await conflictOf(service.reserveOf('pool-5', 'ann'))).toMatchObject({
      code: 'reserve_round_one',
    });
    expect(rpcs).toEqual([]);
  });
});

describe("Cleo takes Ann's seat", () => {
  it('one write in the database, with the ruleset of new bouts, then the audit line', async () => {
    const { service, supabase, rpcs } = world();

    expect(await service.replaceSeat('pool-5', 'ann', { reserveId: 'cleo' }, 'u-1')).toEqual({
      poolId: 'pool-5',
      round: 2,
      entrantId: 'ann',
      reserveId: 'cleo',
    });
    expect(rpcs.find(([name]) => name === 'replace_pool_seat')).toEqual([
      'replace_pool_seat',
      { p_phase: 'r2', p_out: 'ann', p_in: 'cleo', p_match_rules: 'copy-1' },
    ]);
    expect(writesTo(supabase, 'audit_log').map((write) => write.row)).toEqual([
      expect.objectContaining({
        action: 'pool.seat_replaced',
        entity_type: 'pool',
        entity_id: 'pool-5',
        actor_user_id: 'u-1',
        payload_json: { phaseId: 'r2', round: 2, out: 'ann', in: 'cleo' },
      }),
    ]);
  });

  it.each([
    ['gone', 'seat_gone'],
    ['taken', 'reserve_taken'],
    ['round_over', 'seat_round_over'],
    ['started', 'seat_started'],
    ['forfeit_recorded', 'seat_forfeit_recorded'],
  ])('the database answers %s: 409 %s, and no audit line', async (answer, code) => {
    const { service, supabase } = world({ answer });

    expect(
      await conflictOf(service.replaceSeat('pool-5', 'ann', { reserveId: 'cleo' }, 'u-1')),
    ).toMatchObject({
      code,
    });
    expect(writesTo(supabase, 'audit_log')).toEqual([]);
  });

  it('the reserve is told her Pool, as at the draw (call 9); a refusal tells nobody', async () => {
    const told = vi.mocked(tellRoundDrawnLater);
    told.mockClear();
    await world().service.replaceSeat('pool-5', 'ann', { reserveId: 'cleo' }, 'u-1');
    // The seats before the write: those who kept theirs are not told again.
    expect(vi.mocked(seatWordsOf).mock.calls.map(([, phase]) => phase)).toEqual(['r2']);
    expect(told.mock.calls.map(([, phase, before]) => [phase, before])).toEqual([['r2', SEATED]]);

    told.mockClear();
    await world({ answer: 'started' })
      .service.replaceSeat('pool-5', 'ann', { reserveId: 'cleo' }, 'u-1')
      .catch(() => undefined);
    expect(told).not.toHaveBeenCalled();
  });

  it('an answer it does not know is a fault, never a success', async () => {
    const { service } = world({ answer: 'maybe' });
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    await expect(
      service.replaceSeat('pool-5', 'ann', { reserveId: 'cleo' }, 'u-1'),
    ).rejects.toThrow('replace_pool_seat answered maybe');
  });
});

describe("Ann's seat of round 3; round 2's Upper: Ann, Ben, Ugo; Lower: Lea, common above Ugo", () => {
  const after3 = (way: 'common' | 'places') => (plain: ReturnType<typeof rankingWith>) => {
    const tiers = { lower: 1, back: { way } };
    const rows = plain.rows.map((row) => ({
      ...row,
      lastRound: 2,
      tier: row.entrantId === 'lea' ? 'lower' : 'upper',
    }));
    const byId = new Map(rows.map((row) => [row.entrantId, row]));
    const commonRows = ['ann', 'ben', 'lea', 'ugo'].map((id, i) => ({
      ...byId.get(id)!,
      rank: i + 1,
    }));
    const cuts = [
      { goOn: 3, by: 'overall', tiers },
      { goOn: 2, by: 'overall', tiers: null },
    ];
    return { ...plain, format: { poolRounds: 3, cuts, ranking: 'last-round' }, rows, commonRows };
  };
  const round3 = (way: 'common' | 'places', out: string[] = []) =>
    world({ round: 3, ranked: ['ann', 'ben', 'ugo', 'lea'], out, after: after3(way) });

  it.each([
    ['common', 'lea'],
    ['places', 'ugo'],
  ] as const)('back by %s: the reserve is %s, as the draw reads the order', async (way, id) => {
    expect((await round3(way).service.reserveOf('pool-5', 'ann')).reserve?.entrantId).toBe(id);
  });

  it('back by places: a Lower Fighter never takes a seat of round 3, so nobody is left', async () => {
    expect(await round3('places', ['ugo']).service.reserveOf('pool-5', 'ann')).toMatchObject({
      reserve: null,
      why: 'nobody_left',
    });
  });
});

/**
 * S2 part 3, decision 59: round 2 has levels. Ann and Ben are Upper (Pool 5), Cleo and Dan Lower
 * (Pool 6), Eve went home. Ann leaves before her first bout.
 */
describe('a seat of a round with levels', () => {
  const LEVELS: World = {
    ranked: ['ann', 'ben', 'cleo', 'dan', 'eve'],
    seated: ['ann', 'ben', 'cleo', 'dan'],
    tierOf: { ann: 'upper', ben: 'upper', cleo: 'lower', dan: 'lower' },
  };

  it('an Upper seat: the best Lower Fighter whose bouts have not started moves up; Eve takes her seat', async () => {
    const { service } = world({ ...LEVELS, heldFor: { cleo: 'started' } });
    expect(await service.reserveOf('pool-5', 'ann')).toEqual({
      reserve: { entrantId: 'eve', name: 'eve', place: 5 },
      moveUp: { entrantId: 'dan', name: 'dan', poolName: 'Pool 6' },
      why: 'ok',
    });
  });

  it('nobody went home: nobody left, nobody moves up (call 6)', async () => {
    const { service } = world({ ...LEVELS, ranked: ['ann', 'ben', 'cleo', 'dan'] });
    expect(await service.reserveOf('pool-5', 'ann')).toEqual({
      reserve: null,
      moveUp: null,
      why: 'nobody_left',
    });
  });

  it('a Lower Fighter who is out never moves up: the next one does', async () => {
    const { service } = world({ ...LEVELS, out: ['cleo'] });
    expect((await service.reserveOf('pool-5', 'ann')).moveUp?.entrantId).toBe('dan');
  });

  it("Ann's seat may not change and nobody went home: no move-up is offered either", async () => {
    const { service } = world({
      ...LEVELS,
      ranked: ['ann', 'ben', 'cleo', 'dan'],
      heldFor: { ann: 'started' },
    });
    expect(await service.reserveOf('pool-5', 'ann')).toEqual({
      reserve: null,
      moveUp: null,
      why: 'started',
    });
  });

  it('every Lower Fighter started: the one who went home takes the Upper seat (call 6)', async () => {
    const { service } = world({ ...LEVELS, heldFor: { cleo: 'started', dan: 'started' } });
    const answer = await service.reserveOf('pool-5', 'ann');
    expect([answer.reserve?.entrantId, answer.moveUp]).toEqual(['eve', null]);
  });

  it('a Lower seat: the best who went home, nobody moves', async () => {
    const { service } = world({ ...LEVELS, tierOf: { ...LEVELS.tierOf, ann: 'lower' } });
    const answer = await service.reserveOf('pool-5', 'ann');
    expect([answer.reserve?.entrantId, answer.moveUp]).toEqual(['eve', null]);
  });

  it('the move-up is one write in the database, then its audit line', async () => {
    const { service, rpcs, supabase } = world(LEVELS);
    await service.replaceSeat('pool-5', 'ann', { reserveId: 'eve', upId: 'cleo' }, 'u-1');
    expect(rpcs.find(([name]) => name === 'move_up_pool_seat')).toEqual([
      'move_up_pool_seat',
      { p_phase: 'r2', p_out: 'ann', p_up: 'cleo', p_in: 'eve', p_match_rules: 'copy-1' },
    ]);
    expect(rpcs.some(([name]) => name === 'replace_pool_seat')).toBe(false);
    expect(writesTo(supabase, 'audit_log').map((write) => write.row)).toEqual([
      expect.objectContaining({
        action: 'pool.seat_moved_up',
        payload_json: expect.objectContaining({ out: 'ann', up: 'cleo', in: 'eve' }),
      }),
    ]);
  });

  it.each([
    ['up_started', 'move_up_started'],
    ['up_forfeit_recorded', 'move_up_forfeit_recorded'],
    ['up_gone', 'move_up_gone'],
    ['up_taken', 'move_up_taken'],
    ['up_round_over', 'move_up_round_over'],
    ['not_tiers', 'move_up_not_tiers'],
    ['started', 'seat_started'],
    // The second step: Cleo, seatless after the first, can only be "taken" by leaving.
    ['taken', 'move_up_out'],
  ])('the database answers %s: 409 %s, and no audit line', async (answer, code) => {
    const { service, supabase } = world({ ...LEVELS, moveUpAnswer: answer });
    expect(
      await conflictOf(
        service.replaceSeat('pool-5', 'ann', { reserveId: 'eve', upId: 'cleo' }, 'u-1'),
      ),
    ).toMatchObject({ code });
    expect(writesTo(supabase, 'audit_log')).toEqual([]);
  });
});
