import { BadRequestException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DATABASE_REFUSED_CODE } from '@myclash/types/database-refused';
import { DATABASE_REFUSED_MESSAGE } from '../../common/database-failed';
import { OwnWordsError } from '../../common/log-reason';
import { lastFunctionBody, lastFunctionParams } from '../../common/testing/migration-function';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { mockSupabase, selectsFor, type RpcAnswer } from '../../common/testing/supabase-chain';
import { RECORD_END_REASONS, forfeitHoldsMatch } from './forfeit-end-reason';
import { MatchesService } from './matches.service';

/**
 * The colour swap (ruling 1193, migration 0294).
 *
 * Léa fights in red and has two hits; Marc in blue has one. The organiser swaps the colours. The
 * API used to swap the bout's sides with one write, then flip each hit's colour with an upsert of
 * partial rows, which the database refused on every bout with a hit (`a2d248881`): the bout was
 * left half-swapped, Léa's two points on Marc. Now ONE database call swaps the sides, the stored
 * score, and every hit's colour and points, or changes nothing; then the score is recomputed from
 * the hits, keeping a finished bout's result (ruling 1206). What the call does to the rows is
 * proved on a real database by the cascade probe (`scripts/lib/swap-sides-probe.mjs`); here: the
 * call, its failures and refusals, and the recompute after it.
 */
const BOUT = 'm1';
const LOCK_READ =
  'id, red_registration_id, blue_registration_id, red_team_id, blue_team_id, side_order, locked_at';
const SWAPPED = { id: BOUT, red_registration_id: 'reg-marc', blue_registration_id: 'reg-lea' };

function setup(answer: RpcAnswer = () => ({ data: SWAPPED, error: null })) {
  const order: string[] = [];
  const db = mockSupabase(
    {
      matches: {
        rows: [
          {
            id: BOUT,
            red_registration_id: 'reg-lea',
            blue_registration_id: 'reg-marc',
            red_team_id: null,
            blue_team_id: null,
            side_order: 'red_left',
            locked_at: null,
          },
        ],
      },
    },
    {
      swap_exchange_sides: (args) => {
        order.push('rpc swap_exchange_sides');
        return answer(args);
      },
    },
  );
  const scoring = {
    assertNoRecordHolds: vi.fn().mockResolvedValue(undefined),
    // Ruling 1206: the swap's recompute keeps a finished bout's result (`scoring.service.swap-result.test.ts`).
    recomputeKeepingResult: vi.fn(async (matchId: string) => {
      order.push(`recompute ${matchId}`);
      return { redScore: 1, blueScore: 2 };
    }),
    recomputeMatchScore: vi.fn(),
  };
  const service = new MatchesService(
    db as never,
    scoring as never,
    undefined as never,
    undefined as never,
    undefined as never,
  );
  return { db, scoring, service, order };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('MatchesService.swapFighterColor (ruling 1193)', () => {
  it('swaps in one database call, then recomputes the score from the hits', async () => {
    const { db, scoring, service, order } = setup();

    await expect(service.swapFighterColor(BOUT)).resolves.toEqual(SWAPPED);

    expect(db.rpc.mock.calls).toEqual([['swap_exchange_sides', { p_match_id: BOUT }]]);
    expect(order).toEqual(['rpc swap_exchange_sides', `recompute ${BOUT}`]);
    // The correction's question is not asked of a swap (ruling 1206).
    expect(scoring.recomputeMatchScore).not.toHaveBeenCalled();
    // No table write of its own: the hits are not upserted row by row any more.
    expect(db.writes).toEqual([]);
    expect(selectsFor(db.from, 'matches')).toEqual([LOCK_READ]);
    expect(selectsFor(db.from, 'exchanges')).toEqual([]);
  });

  it("names the function's own argument", () => {
    expect(lastFunctionParams('swap_exchange_sides')).toEqual(['p_match_id']);
  });

  it('a blip is a fault in our words, and the score is not recomputed', async () => {
    quietFailedCalls();
    const { service, order } = setup(() => ({
      data: null,
      error: { code: '', message: 'TypeError: fetch failed' },
    }));

    await expect(service.swapFighterColor(BOUT)).rejects.toEqual(
      new OwnWordsError('the call of swap_exchange_sides: no code'),
    );
    expect(order).toEqual(['rpc swap_exchange_sides']);
  });

  it("the database's refusal is a 400 in our words, and the score is not recomputed", async () => {
    quietFailedCalls();
    const { service, order } = setup(() => ({
      data: null,
      error: { code: 'P0001', message: 'another refusal, of match_not_found: too' },
    }));

    const refused = await service.swapFighterColor(BOUT).then(
      () => null,
      (error: unknown) => error,
    );
    expect(refused).toBeInstanceOf(BadRequestException);
    expect((refused as BadRequestException).getResponse()).toEqual({
      code: DATABASE_REFUSED_CODE,
      message: DATABASE_REFUSED_MESSAGE,
    });
    expect(order).toEqual(['rpc swap_exchange_sides']);
  });

  it('a bout deleted since it was read: its own code, still a 400', async () => {
    const { service, order } = setup(() => ({
      data: null,
      error: { code: 'P0001', message: 'match_not_found: the bout no longer exists' },
    }));

    const refused = await service.swapFighterColor(BOUT).then(
      () => null,
      (error: unknown) => error,
    );
    expect(refused).toBeInstanceOf(BadRequestException);
    expect((refused as BadRequestException).getResponse()).toEqual({
      code: 'match_not_found',
      message: 'Match not found',
    });
    expect(order).toEqual(['rpc swap_exchange_sides']);
  });

  it('the function raises the word the API reads', () => {
    expect(lastFunctionBody('swap_exchange_sides')).toContain("'match_not_found: ");
  });

  it('the function moves the slot stamps of a hit (0297)', () => {
    expect(lastFunctionBody('swap_exchange_sides')).toContain(
      'red_team_slot_id = blue_team_slot_id',
    );
  });

  it('a fault that says the word is a fault', async () => {
    quietFailedCalls();
    const { service } = setup(() => ({
      data: null,
      error: { code: '', message: 'match_not_found: said by a proxy' },
    }));

    await expect(service.swapFighterColor(BOUT)).rejects.toEqual(
      new OwnWordsError('the call of swap_exchange_sides: no code'),
    );
  });

  it('a forfeit recorded after the question is refused as the question refuses', async () => {
    quietFailedCalls();
    const { service, order } = setup(() => ({
      data: null,
      error: {
        code: 'P0001',
        message: 'match_held_by_forfeit: a live forfeit record holds the bout',
      },
    }));

    const refused = await service.swapFighterColor(BOUT).then(
      () => null,
      (error: unknown) => error,
    );
    expect(refused).toBeInstanceOf(BadRequestException);
    expect((refused as BadRequestException).getResponse()).toEqual(
      forfeitHoldsMatch().getResponse(),
    );
    expect(forfeitHoldsMatch().getResponse()).toMatchObject({ code: 'match_held_by_forfeit' });
    expect(order).toEqual(['rpc swap_exchange_sides']);
  });

  it("asks the API's own question of a held bout: the same end reasons", () => {
    const listed = /v_match\.end_reason in \(([^)]*)\)/u.exec(
      lastFunctionBody('swap_exchange_sides'),
    );
    const inSql = (listed?.[1] ?? '')
      .split(',')
      .map((reason) => reason.trim().replace(/'/gu, ''))
      .filter(Boolean)
      .sort();
    expect(inSql).toEqual(Object.keys(RECORD_END_REASONS).sort());
  });
});
