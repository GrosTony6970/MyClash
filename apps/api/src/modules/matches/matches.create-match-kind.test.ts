import type { HttpException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  writesTo,
} from '../../common/testing/supabase-chain';
import { withStampedRules } from '../phases/match-rules.fixtures';
import { MatchesService } from './matches.service';

/**
 * The manual bout create: which phases take it (`assertTakesBoutByHand`).
 *
 * In a team Tournament (call 8) none does.
 * The route (`POST phases/:phaseId/matches`) names its two sides by Registration, and no screen
 * calls it. A team Tournament's bouts have a team on each side, so a bout made here would name
 * nobody. It is refused 409 with the reason of 1b-1, `team_tournament_not_supported`, before the
 * piste is checked and before anything is written.
 *
 * In a pool round prepared and not drawn, nobody sits in its Pools yet: the draw would put others in
 * the place of the bout. And a bout of a Pool phase names a Pool of it: without one, round 2 or 3
 * could not be drawn again.
 */
const DTO = {
  phaseId: 'phase-1',
  liceId: 'lice-1',
  redRegistrationId: 'r',
  blueRegistrationId: 'b',
};

function setup(entrantKind: unknown, phase: Record<string, unknown> = {}) {
  const db = mockSupabase(
    ...withStampedRules({
      phases: {
        rows: [
          {
            id: 'phase-1',
            tournament_id: 't-1',
            type: 'single_elim',
            round: 1,
            drawn_at: null,
            tournaments: { entrant_kind: entrantKind },
            pools: [],
            ...phase,
          },
        ],
      },
      tournaments: { rows: [{ id: 't-1', ruleset_code: 'TF_v1', ruleset_version: '1.0.0' }] },
      matches: { returning: { id: 'm-new' }, rows: [] },
    }),
  );
  const placement = { placeMatches: vi.fn().mockResolvedValue(undefined) };
  const service = new MatchesService(
    db as never,
    {} as never,
    { refresh: vi.fn().mockResolvedValue(undefined) } as never,
    placement as never,
    {} as never,
  );
  return { db, placement, service };
}

const refusalOf = (attempt: Promise<unknown>) =>
  attempt.then(
    () => null,
    (error: unknown) => error as HttpException,
  );

describe('createMatch in a team Tournament (call 8)', () => {
  it('is refused 409 team_tournament_not_supported, before anything is placed or written', async () => {
    const { db, placement, service } = setup('team');

    const thrown = await refusalOf(service.createMatch(DTO as never));

    expect(thrown?.getStatus()).toBe(409);
    // Its own sentence: the bracket and Swiss one says a team Tournament runs Pools, which reads
    // as an invitation on a bout refused inside a team Pool.
    expect(thrown?.getResponse()).toEqual({
      reason: 'team_tournament_not_supported',
      message: 'A bout of a team Tournament is not made by hand: its Pools make their bouts.',
    });
    expect(placement.placeMatches).not.toHaveBeenCalled();
    expect(db.writes).toEqual([]);
    expect(selectsFor(db.from, 'phases')).toEqual([
      'id, type, round, drawn_at, tournaments!inner(entrant_kind), pools(id)',
    ]);
    expect(filtersFor(db.from, 'phases', 'eq')).toEqual([['id', 'phase-1']]);
  });

  it('refuses a phase whose kind was not read, rather than pass it for individual', async () => {
    const { db, service } = setup(undefined);

    await expect(service.createMatch(DTO as never)).rejects.toThrow(/kind was not read/);
    expect(db.writes).toEqual([]);
  });

  it('a bracket phase takes it, with no Pool', async () => {
    const { db, service } = setup('individual');

    await service.createMatch({ ...DTO, liceId: undefined } as never);

    expect(writesTo(db, 'matches').map((write) => write.op)).toEqual(['insert']);
  });

  it('answers 404 for a phase it cannot find, and writes nothing', async () => {
    const { db, service } = setup('individual');

    const thrown = await refusalOf(
      service.createMatch({ ...DTO, phaseId: 'phase-missing' } as never),
    );

    expect(thrown?.getStatus()).toBe(404);
    expect(db.writes).toEqual([]);
  });
});

describe('createMatch in a Pool phase', () => {
  const POOLS = [{ id: 'pool-1' }, { id: 'pool-2' }];
  const ROUND_2 = { type: 'pool', round: 2, drawn_at: null, pools: POOLS };
  const DRAWN = { ...ROUND_2, drawn_at: '2026-12-19T13:00:00Z' };
  const IN_POOL = { ...DTO, liceId: undefined, poolId: 'pool-2' };

  /** The refusal of `dto` in `phase`, with nothing placed and nothing written. */
  async function refusedIn(phase: Record<string, unknown>, dto: Record<string, unknown>) {
    const { db, placement, service } = setup('individual', phase);
    const thrown = await refusalOf(service.createMatch(dto as never));
    expect(placement.placeMatches).not.toHaveBeenCalled();
    expect(db.writes).toEqual([]);
    return { status: thrown?.getStatus(), body: thrown?.getResponse() };
  }

  it('a round prepared and not drawn: 409 round_not_drawn, as its seats', async () => {
    expect(await refusedIn(ROUND_2, { ...IN_POOL, liceId: 'lice-1' })).toEqual({
      status: 409,
      body: {
        code: 'round_not_drawn',
        message: 'This pool round is prepared and not drawn yet: its seats come with the draw.',
      },
    });
  });

  const NEEDS_POOL = {
    status: 400,
    body: {
      code: 'bout_needs_its_pool',
      message: 'A bout made by hand in a Pool phase names one of the Pools of that phase.',
    },
  };
  it.each([
    ['names no Pool', DRAWN, { ...IN_POOL, poolId: undefined }],
    ['names a Pool of another phase', DRAWN, { ...IN_POOL, poolId: 'pool-9' }],
    ['names no Pool, round 1', { ...DRAWN, round: 1, drawn_at: null }, DTO],
    ['names a Pool from a bracket phase', { type: 'single_elim' }, IN_POOL],
  ])('a bout that %s: 400 bout_needs_its_pool', async (_, phase, dto) => {
    expect(await refusedIn(phase, dto)).toEqual(NEEDS_POOL);
  });

  it.each([
    ['round 1, which is never drawn', { ...ROUND_2, round: 1 }],
    ['a drawn round 2', DRAWN],
  ])('%s takes a bout in one of its Pools', async (_, phase) => {
    const { db, service } = setup('individual', phase);

    await service.createMatch(IN_POOL as never);

    expect(writesTo(db, 'matches').map((write) => write.row)).toMatchObject([
      { phase_id: 'phase-1', pool_id: 'pool-2' },
    ]);
  });
});
