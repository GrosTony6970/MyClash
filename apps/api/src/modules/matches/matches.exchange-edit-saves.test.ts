import { BadRequestException, Logger } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { captureApiException } from '../../common/observability/sentry';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  mockSupabase,
  scopedTo,
  selectsFor,
  supabaseChain,
  writesTo,
} from '../../common/testing/supabase-chain';
import { MatchesService } from './matches.service';

vi.mock('../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));

/**
 * Ruling 1153: the edit of a hit checks the saves nobody checked.
 *
 * An edit voids the old hit, then inserts the hit that replaces it: two writes, no transaction.
 * The void went unchecked, so a failed void left the old hit counting beside its replacement; a
 * failed insert left the old hit void and nothing in its place. And the read of the next sequence
 * answered 1 when it failed.
 */
const FETCH_FAILED = { code: '', message: 'TypeError: fetch failed', details: '', hint: '' };
const SEQUENCE_TAKEN = {
  code: '23505',
  message: 'duplicate key value violates unique constraint "exchanges_match_id_sequence_key"',
  details: 'Key (match_id, sequence)=(m1, 4) already exists.',
  hint: null,
};
const EDIT = {
  type: 'clean',
  firstStrikerColor: 'blue',
  firstStrikeValue: 2,
  reason: 'wrong side',
};

/** One hit, Red's 3, on a bout in play; `fail` names the write or read of `exchanges` that fails. */
function editOn(fail: 'void' | 'insert' | 'sequence' | 'put-back' | 'insert+put-back') {
  const db = mockSupabase({
    exchanges: {
      rows: [{ id: 'ex-1', match_id: 'm1', sequence: 3, round_number: 1, voided: false }],
      returning: { id: 'ex-2' },
    },
    matches: { rows: [{ id: 'm1', locked_at: null, match_rules: { ruleset_config: {} } }] },
  });
  const scoring = {
    recomputeMatchScore: vi.fn().mockResolvedValue({ redScore: 3, blueScore: 0 }),
    assertCorrectionLands: vi.fn().mockResolvedValue(undefined),
  };
  const real = db.service.from;
  db.service.from = vi.fn((table: string) => {
    const chain = real(table);
    if (table !== 'exchanges') return chain;
    const { update, insert, select } = chain;
    const fails = (what: string) => fail === what || fail.split('+').includes(what);
    chain.update = vi.fn((row: Record<string, unknown>) => {
      const putBack = row['voided'] === false;
      if ((putBack && fails('put-back')) || (!putBack && fails('void'))) {
        return supabaseChain({ data: null, error: FETCH_FAILED });
      }
      return update(row);
    }) as never;
    chain.insert = vi.fn((row: Record<string, unknown>) =>
      fails('insert') ? supabaseChain({ data: null, error: SEQUENCE_TAKEN }) : insert(row),
    ) as never;
    chain.select = vi.fn((columns: string) =>
      columns === 'sequence' && fails('sequence')
        ? supabaseChain({ data: null, error: FETCH_FAILED })
        : select(columns),
    ) as never;
    return chain;
  }) as never;
  const service = new MatchesService(
    db as never,
    scoring as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { db, scoring, edit: () => service.editExchange('ex-1', EDIT as never) };
}

const outcome = (attempt: Promise<unknown>) =>
  attempt.then(
    () => null,
    (error: unknown) => error,
  );

beforeEach(() => {
  vi.clearAllMocks();
  quietFailedCalls();
});

describe('the edit of a hit (ruling 1153)', () => {
  it('a void that fails is a fault, and nothing replaces the hit', async () => {
    const t = editOn('void');

    expect(await outcome(t.edit())).toEqual(new OwnWordsError('the write of exchanges: no code'));

    expect(writesTo(t.db, 'exchanges')).toEqual([]);
    expect(t.scoring.recomputeMatchScore).not.toHaveBeenCalled();
  });

  it('an insert that fails puts the void back and scores the bout, then fails', async () => {
    const t = editOn('insert');

    const error = await outcome(t.edit());

    expect(error).toBeInstanceOf(BadRequestException);
    const [voided, putBack] = writesTo(t.db, 'exchanges');
    expect(voided?.row).toEqual({ voided: true, voided_reason: 'wrong side' });
    expect(putBack?.op).toBe('update');
    expect(putBack?.row).toEqual({ voided: false, voided_reason: null });
    expect(putBack?.filters).toEqual([{ method: 'eq', args: ['id', 'ex-1'] }]);
    expect(scopedTo(putBack, 'id')).toBe('ex-1');
    expect(t.scoring.recomputeMatchScore).toHaveBeenCalledWith('m1');
    expect(captureApiException).not.toHaveBeenCalled();
  });

  it('a put-back that fails is logged and reported, and the insert still fails the edit', async () => {
    const t = editOn('insert+put-back');
    const logged = vi.mocked(Logger.prototype.error);

    const error = await outcome(t.edit());

    expect(error).toBeInstanceOf(BadRequestException);
    expect(captureApiException).toHaveBeenCalledOnce();
    expect(vi.mocked(captureApiException).mock.calls[0]).toEqual([
      new OwnWordsError('the write of exchanges: no code'),
      { door: 'matches/exchange-edit' },
    ]);
    expect(logged.mock.calls.map(([line]) => String(line))).toContain(
      'the write of exchanges failed: no code',
    );
    // The bout is scored from its sheet as it stands, the old hit still void.
    expect(t.scoring.recomputeMatchScore).toHaveBeenCalledWith('m1');
  });

  it('a score that cannot be read again after the put-back does not hide the insert failing', async () => {
    const t = editOn('insert');
    const logged = vi.mocked(Logger.prototype.error);
    logged.mockImplementation(() => undefined);
    const fault = new OwnWordsError('the read of exchanges: no code');
    t.scoring.recomputeMatchScore.mockRejectedValue(fault);

    const error = await outcome(t.edit());

    expect((error as BadRequestException).getResponse()).toMatchObject({
      code: 'database_refused',
    });
    expect(vi.mocked(captureApiException).mock.calls).toEqual([
      [fault, { door: 'matches/exchange-edit' }],
    ]);
    expect(logged.mock.calls.map(([line]) => String(line))).toContain(
      'Match m1 was not scored again (matches/exchange-edit): the read of exchanges: no code',
    );
  });

  it('a read of the next sequence that fails is a fault, before any write', async () => {
    const t = editOn('sequence');

    expect(await outcome(t.edit())).toEqual(new OwnWordsError('the read of exchanges: no code'));

    expect(selectsFor(t.db.from, 'exchanges')).toEqual(['*', 'sequence']);
    expect(t.db.writes).toEqual([]);
    expect(t.scoring.assertCorrectionLands).not.toHaveBeenCalled();
  });
});
