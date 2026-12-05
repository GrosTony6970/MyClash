import { HttpException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DATABASE_REFUSED_CODE } from '@myclash/types/database-refused';
import { DATABASE_REFUSED_MESSAGE } from '../../common/database-failed';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { supabaseChain, writesTo, type SupabaseRow } from '../../common/testing/supabase-chain';
import {
  BOUT,
  HALTED,
  NOW,
  PRESS,
  RUNNING,
  collide,
  refusalOf,
  row,
  wroteNothing,
} from './clock-late-press.fixtures';
import { BLUE_LEADS, ROUND_1_CLOSED, STAFF, endRound, series, written } from './round-end.fixtures';

/** A late "End round" the server never took, and the "End round" of a pad with a network. */
beforeEach(() => {
  vi.useFakeTimers({ now: new Date(NOW) });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('a late "End round" the server does not hold', () => {
  it('is done, and writes nothing, when that round is closed', async () => {
    const { db, scoring } = series(BLUE_LEADS, HALTED, ROUND_1_CLOSED);

    await expect(scoring.endRoundOnTime(BOUT, STAFF, endRound('10:01:30'))).resolves.toEqual({
      redScore: 1,
      blueScore: 2,
    });
    wroteNothing(db);
  });

  it.each(['completed', 'archived'])('is refused on a %s Event', async (eventStatus) => {
    const { db, scoring } = series(BLUE_LEADS, RUNNING, {}, eventStatus);

    expect(await refusalOf(scoring.endRoundOnTime(BOUT, STAFF, endRound('10:01:30')))).toEqual({
      status: 409,
      code: 'event_results_frozen',
    });
    wroteNothing(db);
  });

  it.each<[string, SupabaseRow, ReturnType<typeof endRound>, string]>([
    ['a completed bout', { status: 'completed' }, endRound('10:01:30'), 'bout_completed'],
    ['a round the bout is not in', {}, endRound('10:01:30', 2), 'round_not_open'],
    [
      'a press of more than a day ago',
      {},
      { ...endRound('10:01:30'), pressedAt: '2026-04-24T10:59:59.000Z' },
      'clock_press_too_old',
    ],
  ])('is refused for %s', async (_, bout, late, code) => {
    const { db, scoring } = series(BLUE_LEADS, RUNNING, bout);

    expect(await refusalOf(scoring.endRoundOnTime(BOUT, STAFF, late))).toEqual({
      status: 409,
      code,
    });
    wroteNothing(db);
  });

  it('is refused when the bout was reset after the tap', async () => {
    const { db, scoring } = series(BLUE_LEADS, [...RUNNING, row(2, 'reset_match', '10:30:00')]);

    expect(await refusalOf(scoring.endRoundOnTime(BOUT, STAFF, endRound('10:01:30')))).toEqual({
      status: 409,
      code: 'scored_before_reset',
    });
    wroteNothing(db);
  });

  it('is written at the next sequence when its own was taken', async () => {
    const { db, rows, scoring } = series();
    collide(db, 1, () => rows.push(row(2, 'adjust_time', '10:00:35')));

    await scoring.endRoundOnTime(BOUT, STAFF, endRound('10:01:30'));

    expect(writesTo(db, 'match_events')[0]?.row).toMatchObject({
      sequence: 3,
      type: 'round_end',
      client_uuid: PRESS,
    });
  });

  it('asks every rule again when its sequence was taken: a bout reset meanwhile takes none', async () => {
    // The row that won was a Reset. A new sequence alone would end a round of
    // the fight that was cancelled.
    const { db, rows, scoring } = series();
    collide(db, 1, () => rows.push(row(2, 'reset_match', '10:30:00')));

    expect(await refusalOf(scoring.endRoundOnTime(BOUT, STAFF, endRound('10:01:30')))).toEqual({
      status: 409,
      code: 'scored_before_reset',
    });
    wroteNothing(db);
  });

  it('is a bad request on a bout that is not a best-of', async () => {
    // The bout's copy of its rules names no best-of.
    const single = {
      ruleset_code: 'TF_v1',
      ruleset_version: '1.0.0',
      ruleset_config: { matchFormat: {} },
      scoring_config_json: {},
    };
    const { db, scoring } = series(BLUE_LEADS, RUNNING, { match_rules: single });

    await expect(scoring.endRoundOnTime(BOUT, STAFF, endRound('10:01:30'))).rejects.toThrow(
      'Not a best-of match',
    );
    wroteNothing(db);
  });

  /** The bout write of "End round" answers `error`. */
  const failBoutWrite = (db: ReturnType<typeof series>['db'], error: SupabaseRow) => {
    const real = db.service.from;
    db.service.from = vi.fn((table: string) => {
      const chain = real(table);
      if (table !== 'matches') return chain;
      chain.update = vi.fn(() => supabaseChain({ data: null, error: error as never })) as never;
      return chain;
    }) as never;
  };

  // `databaseFailed`: the database's own text never reaches the caller.
  it('says so, as a fault a pad sends again, when the bout row is not updated', async () => {
    quietFailedCalls();
    const { db, scoring } = series();
    failBoutWrite(db, { code: '', message: 'TypeError: fetch failed', details: '', hint: '' });
    const sent = scoring.endRoundOnTime(BOUT, STAFF, endRound('10:01:30'));

    await expect(sent).rejects.toEqual(new OwnWordsError('the write of matches: no code'));
    await expect(sent).rejects.not.toBeInstanceOf(HttpException);
  });

  it('answers a refusal of the bout write as the database refusal, in our words', async () => {
    quietFailedCalls();
    const { db, scoring } = series();
    failBoutWrite(db, { code: '23514', message: 'violates check constraint "x"' });

    const error = await scoring.endRoundOnTime(BOUT, STAFF, endRound('10:01:30')).then(
      () => null,
      (e: unknown) => e,
    );

    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getResponse()).toEqual({
      code: DATABASE_REFUSED_CODE,
      message: DATABASE_REFUSED_MESSAGE,
    });
  });
});

describe('"End round" of the pad of before, with no id', () => {
  it('closes the round now: the bout, then a line with no id, then the clock', async () => {
    const { db, scoring } = series();

    await expect(scoring.endRoundOnTime(BOUT, STAFF)).resolves.toEqual({
      redScore: 1,
      blueScore: 2,
    });

    expect(written(db)).toEqual([
      'matches update',
      'match_events round_end',
      'match_events halt',
      'matches update',
    ]);
    const [line, halt] = writesTo(db, 'match_events').map((write) => write.row);
    expect(line).toMatchObject({ type: 'round_end', occurred_at: NOW });
    expect(line).not.toHaveProperty('client_uuid');
    expect(halt).toMatchObject({ type: 'halt', occurred_at: NOW });
  });

  it('closes the round also when its line cannot be written', async () => {
    quietFailedCalls();
    const { db, scoring } = series();
    collide(db, 1);

    await expect(scoring.endRoundOnTime(BOUT, STAFF)).resolves.toEqual({
      redScore: 1,
      blueScore: 2,
    });
    expect(writesTo(db, 'matches')[0]?.row).toMatchObject({ awaiting_round_advance: true });
  });

  it.each<[string, SupabaseRow, string, string]>([
    ['a completed bout', { status: 'completed' }, 'Match is already completed', 'bout_completed'],
    [
      'a round that waits for the next one',
      { ...ROUND_1_CLOSED, status: 'completed' },
      'Match is already completed',
      'bout_completed',
    ],
    [
      'a round already ended',
      ROUND_1_CLOSED,
      'Round already ended — advance to the next round',
      'round_awaits_advance',
    ],
    [
      'a round already closed',
      { ...ROUND_1_CLOSED, awaiting_round_advance: false },
      'Round already closed',
      'round_not_open',
    ],
  ])('refuses %s in the words the pad of today reads', async (_, bout, words, code) => {
    const { db, scoring } = series(BLUE_LEADS, HALTED, bout);

    const refused = scoring.endRoundOnTime(BOUT, STAFF);

    await expect(refused).rejects.toMatchObject({
      status: 400,
      response: { message: words, code },
    });
    wroteNothing(db);
  });
});
