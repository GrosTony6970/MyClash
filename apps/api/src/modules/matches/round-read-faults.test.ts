import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { supabaseChain, type SupabaseRow } from '../../common/testing/supabase-chain';
import { BOUT, NOW, wroteNothing } from './clock-late-press.fixtures';
import { advance, series as advanceSeries, STAFF } from './round-advance.fixtures';
import { endRound, series as endSeries } from './round-end.fixtures';

/**
 * A blip on what the two round doors read (ruling 1148). "End round" and "Start round N+1" wait in
 * the tablet's queue: a fault is sent again by itself. Read as "no such bout", a blip answered 404
 * `match_not_found`; read as an empty sheet, it closed the round on no hits.
 */

const BLIP = { code: '', message: 'TypeError: fetch failed', details: '', hint: '' };

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(NOW) });
  quietFailedCalls();
});
afterEach(() => {
  vi.useRealTimers();
});

type Db = ReturnType<typeof endSeries>['db'];

/** Every read of `table` fails with `error`; its writes are the seeded ones. */
function failReads(db: Db, table: string, error: SupabaseRow) {
  const real = db.service.from;
  db.service.from = vi.fn((name: string) => {
    const chain = real(name);
    if (name !== table) return chain;
    chain.select = vi.fn(() => supabaseChain({ data: null, error: error as never })) as never;
    return chain;
  }) as never;
}

describe('a round door whose read meets a blip', () => {
  it.each(['matches', 'exchanges', 'match_penalties'])(
    '"End round", late or of now: a fault on %s, and nothing is written',
    async (table) => {
      for (const late of [endRound('10:01:30'), null]) {
        const { db, scoring } = endSeries();
        failReads(db, table, BLIP);

        await expect(scoring.endRoundOnTime(BOUT, STAFF, late)).rejects.toEqual(
          new OwnWordsError(`the read of ${table}: no code`),
        );
        wroteNothing(db);
      }
    },
  );

  it('"Start round 2", late or of now: a fault, and nothing is written', async () => {
    for (const late of [advance('10:05:00'), null]) {
      const { db, scoring } = advanceSeries();
      failReads(db, 'matches', BLIP);

      await expect(scoring.advanceRound(BOUT, STAFF, late)).rejects.toEqual(
        new OwnWordsError('the read of matches: no code'),
      );
      wroteNothing(db);
    }
  });

  it('a bout that is not there is still a 404', async () => {
    const answer = { response: { message: 'Match not found', code: 'match_not_found' } };

    await expect(endSeries().scoring.endRoundOnTime('m2', STAFF, null)).rejects.toMatchObject(
      answer,
    );
    await expect(advanceSeries().scoring.advanceRound('m2', STAFF, null)).rejects.toMatchObject(
      answer,
    );
  });
});
