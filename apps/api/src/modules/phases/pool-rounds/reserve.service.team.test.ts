/**
 * A reserve team takes a seat of pool round 2, and a Lower team moves up (`reserve.service.ts`;
 * slice 6 part 2, ruling 1427). Round 1 ranked teams Ann, Ben, Cleo and Dan, best first; Ann and
 * Ben went on to Pool 5. What the database does with the seat is the cascade probe's
 * (`scripts/lib/pool-seat-team-probe.mjs`); here, what the API reads and asks it.
 */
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

/** Round 3 after a team round 2 with levels, back by one common table: Lea (Lower) above Ugo. */
describe("team Ann's seat of round 3, back by one common table", () => {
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
      { goOn: 2, by: 'overall', tiers: null },
    ];
    return { ...plain, format: { poolRounds: 3, cuts, ranking: 'last-round' }, rows, commonRows };
  };

  it('the reserve comes from the common order: team Lea', async () => {
    const { service } = teams({ round: 3, ranked: ['ann', 'ben', 'ugo', 'lea'], after: common });
    expect((await service.reserveOf('pool-5', 'ann')).reserve?.entrantId).toBe('lea');
  });
});
