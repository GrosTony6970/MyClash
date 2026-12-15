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
}

/** The ranking after round 1, those of `cutEarlier` cut before it. */
function rankingWith(cutEarlier: readonly string[]) {
  const ranked = oneRoundAfter(RANKED, [{ poolId: 'pool-1', ids: RANKED }]);
  const rows = ranked.rows.map((row) =>
    cutEarlier.includes(row.entrantId) ? { ...row, lastRound: 0 } : row,
  );
  return { ...ranked, rows };
}

function world(w: World = {}) {
  const seated = w.seated ?? ['ann', 'ben'];
  const out = w.out ?? [];
  const rpcs: Array<[string, Record<string, unknown>]> = [];
  const answer = (name: string, data: unknown) => (args: Record<string, unknown>) => {
    rpcs.push([name, args]);
    return { data, error: null };
  };
  const supabase = mockSupabase(
    {
      pools: {
        rows: [{ id: 'pool-5', phase_id: 'r2', phases: { round: w.round ?? 2, tournament_id: T } }],
      },
      pool_members: {
        rows: seated.map((id) => ({
          registration_id: id,
          pools: { phase_id: 'r2' },
          'pools.phase_id': 'r2',
        })),
      },
      registrations: {
        rows: RANKED.map((id) => ({
          id,
          tournament_id: T,
          status: out.includes(id) ? 'withdrawn' : 'registered',
          out_since: out.includes(id) ? '2026-12-19T12:00:00Z' : null,
        })),
      },
      matches: { rows: [] },
      audit_log: { rows: [] },
    },
    {
      stamp_match_rules: answer('stamp_match_rules', 'copy-1'),
      pool_seat_replace_refusal: answer('pool_seat_replace_refusal', w.held ?? null),
      replace_pool_seat: answer('replace_pool_seat', w.answer ?? 'done'),
    },
  );
  const after = rankingWith(w.cutEarlier ?? []);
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
      why: 'ok',
    });
    expect(rankingAfter.mock.calls).toEqual([[T, 1]]);
    expect(rpcs).toEqual([['pool_seat_replace_refusal', { p_phase: 'r2', p_out: 'ann' }]]);
    expect(selectsFor(supabase.from, 'pools')).toEqual([
      'id, phase_id, phases!inner(round, tournament_id)',
    ]);
    expect(selectsFor(supabase.from, 'pool_members')).toEqual([
      'registration_id, pools!inner(phase_id)',
    ]);
    expect(filtersFor(supabase.from, 'pool_members', 'eq')).toEqual([['pools.phase_id', 'r2']]);
  });

  it.each(['round_over', 'started', 'forfeit_recorded'])(
    'a bout of hers %s: Replace waits, and the reserve is named',
    async (held) => {
      const { service } = world({ held });

      expect(await service.reserveOf('pool-5', 'ann')).toEqual({
        reserve: { entrantId: 'cleo', name: 'cleo', place: 3 },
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

    expect(await service.replaceSeat('pool-5', 'ann', 'cleo', 'u-1')).toEqual({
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

    expect(await conflictOf(service.replaceSeat('pool-5', 'ann', 'cleo', 'u-1'))).toMatchObject({
      code,
    });
    expect(writesTo(supabase, 'audit_log')).toEqual([]);
  });

  it('the reserve is told her Pool, as at the draw (call 9); a refusal tells nobody', async () => {
    const told = vi.mocked(tellRoundDrawnLater);
    told.mockClear();
    await world().service.replaceSeat('pool-5', 'ann', 'cleo', 'u-1');
    // The seats before the write: those who kept theirs are not told again.
    expect(vi.mocked(seatWordsOf).mock.calls.map(([, phase]) => phase)).toEqual(['r2']);
    expect(told.mock.calls.map(([, phase, before]) => [phase, before])).toEqual([['r2', SEATED]]);

    told.mockClear();
    await world({ answer: 'started' })
      .service.replaceSeat('pool-5', 'ann', 'cleo', 'u-1')
      .catch(() => undefined);
    expect(told).not.toHaveBeenCalled();
  });

  it('an answer it does not know is a fault, never a success', async () => {
    const { service } = world({ answer: 'maybe' });
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    await expect(service.replaceSeat('pool-5', 'ann', 'cleo', 'u-1')).rejects.toThrow(
      'replace_pool_seat answered maybe',
    );
  });
});
