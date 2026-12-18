/**
 * A reserve team takes a seat of pool round 2, and a Lower team moves up (`reserve.service.ts`;
 * slice 6 part 2, ruling 1427). Round 1 ranked teams Ann, Ben, Cleo and Dan, best first; Ann and
 * Ben went on to Pool 5. What the database does with the seat is the cascade probe's
 * (`scripts/lib/pool-seat-team-probe.mjs`); here, what the API reads and asks it.
 */
import { ConflictException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { filtersFor, selectsFor } from '../../../common/testing/supabase-chain';
import { type World, type rankingWith, world } from './reserve.service.fixtures';

vi.mock('../../notifications/event-handlers/pool-round-notice', () => ({
  seatWordsOf: vi.fn(async () => new Map()),
  tellRoundDrawnLater: vi.fn(),
}));

afterEach(() => vi.restoreAllMocks());

const teams = (w: World = {}) => world({ ...w, kind: 'team' });

describe("who would take team Ann's seat of round 2", () => {
  it('the next team of the ranking still in: Dan, team Cleo is out (read from the teams)', async () => {
    const { service, supabase } = teams({ out: ['cleo'] });
    expect(await service.reserveOf('pool-5', 'ann')).toEqual({
      reserve: { entrantId: 'dan', name: 'dan', place: 4 },
      moveUp: null,
      why: 'ok',
    });
    expect(selectsFor(supabase.from, 'tournaments')).toEqual(['entrant_kind']);
    // Paged by id: a second page is asked for, and comes back empty.
    expect(new Set(selectsFor(supabase.from, 'teams'))).toEqual(new Set(['id, out_since']));
    expect(filtersFor(supabase.from, 'teams', 'not')[0]).toEqual(['out_status', 'is', null]);
    expect(selectsFor(supabase.from, 'registrations')).toEqual([]);
  });

  it('a seated team is never the reserve: the seats are read by team', async () => {
    const { service, supabase } = teams();
    expect((await service.reserveOf('pool-5', 'ann')).reserve?.entrantId).toBe('cleo');
    expect(selectsFor(supabase.from, 'pool_members')).toEqual([
      'registration_id, team_id, pools!inner(phase_id, tier, name)',
    ]);
  });
});

/** Round 2 has levels: Ann and Ben Upper (Pool 5), Cleo and Dan Lower (Pool 6), Eve went home. */
describe('a seat of a team round with levels', () => {
  const LEVELS: World = {
    ranked: ['ann', 'ben', 'cleo', 'dan', 'eve'],
    seated: ['ann', 'ben', 'cleo', 'dan'],
    tierOf: { ann: 'upper', ben: 'upper', cleo: 'lower', dan: 'lower' },
  };

  it('an Upper seat: the best Lower team moves up, team Eve takes its seat', async () => {
    const { service } = teams(LEVELS);
    expect(await service.reserveOf('pool-5', 'ann')).toEqual({
      reserve: { entrantId: 'eve', name: 'eve', place: 5 },
      moveUp: { entrantId: 'cleo', name: 'cleo', poolName: 'Pool 6' },
      why: 'ok',
    });
  });

  it('a Lower team that is out never moves up: the next one does', async () => {
    const { service } = teams({ ...LEVELS, out: ['cleo'] });
    expect((await service.reserveOf('pool-5', 'ann')).moveUp?.entrantId).toBe('dan');
  });

  it('the replace and the move-up hand the team ids to the database', async () => {
    const replaced = teams(LEVELS);
    await replaced.service.replaceSeat('pool-5', 'ann', { reserveId: 'eve' }, 'u-1');
    expect(replaced.rpcs.find(([name]) => name === 'replace_pool_seat')).toEqual([
      'replace_pool_seat',
      { p_phase: 'r2', p_out: 'ann', p_in: 'eve', p_match_rules: 'copy-1' },
    ]);
    const moved = teams(LEVELS);
    await moved.service.replaceSeat('pool-5', 'ann', { reserveId: 'eve', upId: 'cleo' }, 'u-1');
    expect(moved.rpcs.find(([name]) => name === 'move_up_pool_seat')).toEqual([
      'move_up_pool_seat',
      { p_phase: 'r2', p_out: 'ann', p_up: 'cleo', p_in: 'eve', p_match_rules: 'copy-1' },
    ]);
  });
});

/** An API client shows a refusal's `message`: to a team Tournament it speaks of a team. */
describe("the database refuses team Ann's seat", () => {
  const LEVELS: World = { seated: ['ann', 'cleo'], tierOf: { ann: 'upper', cleo: 'lower' } };
  const refusal = async (w: World, choice: { reserveId: string; upId?: string }) => {
    const error = await world(w)
      .service.replaceSeat('pool-5', 'ann', choice, 'u-1')
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictException);
    return (error as ConflictException).getResponse() as { code: string; message: string };
  };

  it.each([
    ['gone', 'seat_gone', 'This team has no seat in the round any more.'],
    [
      'started',
      'seat_started',
      'A bout of this team has started: its seat can no longer go to a reserve.',
    ],
    [
      'forfeit_recorded',
      'seat_forfeit_recorded',
      'A forfeit or a card was recorded by hand on a bout of this team: take it back first.',
    ],
  ])('the replace answers %s: 409 %s, in team words', async (answer, code, message) => {
    expect(await refusal({ kind: 'team', answer }, { reserveId: 'eve' })).toEqual({
      code,
      message,
    });
  });

  it.each([
    ['up_gone', 'move_up_gone', 'The Lower team has no seat in the round any more.'],
    [
      'up_started',
      'move_up_started',
      'A bout of the Lower team has started: it can no longer move up.',
    ],
    [
      'up_forfeit_recorded',
      'move_up_forfeit_recorded',
      'A forfeit or a card was recorded by hand on a bout of the Lower team.',
    ],
    [
      'not_tiers',
      'move_up_not_tiers',
      'A move-up takes an Upper seat for a Lower team: the levels no longer fit.',
    ],
    ['taken', 'move_up_out', 'The Lower team left the Tournament: it can no longer move up.'],
  ])('the move-up answers %s: 409 %s, in team words', async (answer, code, message) => {
    const w: World = { ...LEVELS, kind: 'team', moveUpAnswer: answer };
    expect(await refusal(w, { reserveId: 'eve', upId: 'cleo' })).toEqual({ code, message });
  });

  it('a refusal with no one named keeps its words', async () => {
    expect((await refusal({ kind: 'team', answer: 'taken' }, { reserveId: 'eve' })).message).toBe(
      'The reserve is out of the Tournament, or already has a seat in the round.',
    );
  });

  it('the kind is read before the write: a failed read changes no seat', async () => {
    const { service, rpcs } = world({ kind: 'team', kindReadFails: true, answer: 'started' });
    await expect(
      service.replaceSeat('pool-5', 'ann', { reserveId: 'eve' }, 'u-1'),
    ).rejects.toThrow();
    expect(rpcs.map(([name]) => name)).not.toContain('replace_pool_seat');
  });

  it('a Fighter Tournament still hears of a Fighter', async () => {
    expect((await refusal({ answer: 'gone' }, { reserveId: 'cleo' })).message).toBe(
      'This Fighter has no seat in the round any more.',
    );
    const up = await refusal(
      { ...LEVELS, moveUpAnswer: 'taken' },
      { reserveId: 'eve', upId: 'cleo' },
    );
    expect(up.message).toBe('The Lower Fighter left the Tournament: she can no longer move up.');
  });
});

/**
 * Round 3 after a team round 2 with levels, back by one common table: Lea (Lower) above Ugo. Round
 * 3 has levels too, and team Ann's seat is Lower: "places" would fill it from the ranking (Ugo).
 */
describe("team Ann's Lower seat of round 3, back by one common table", () => {
  const common = (plain: ReturnType<typeof rankingWith>) => {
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
      { goOn: 3, by: 'overall', tiers: { lower: 1, back: { way: 'common' } } },
      { goOn: 2, by: 'overall', tiers: { lower: 1, back: { way: 'places' } } },
    ];
    return { ...plain, format: { poolRounds: 3, cuts, ranking: 'last-round' }, rows, commonRows };
  };

  it('the reserve comes from the common order: team Lea, and nobody moves up', async () => {
    const { service } = teams({
      round: 3,
      ranked: ['ann', 'ben', 'ugo', 'lea'],
      tierOf: { ann: 'lower', ben: 'upper' },
      after: common,
    });
    expect(await service.reserveOf('pool-5', 'ann')).toMatchObject({
      reserve: { entrantId: 'lea' },
      moveUp: null,
    });
  });
});
