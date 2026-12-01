import { BadRequestException, Logger } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DATABASE_REFUSED_CODE } from '@myclash/types/database-refused';
import { DATABASE_REFUSED_MESSAGE } from '../../common/database-failed';
import { OwnWordsError } from '../../common/log-reason';
import { captureApiException } from '../../common/observability/sentry';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  mockSupabase,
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

type Row = Record<string, unknown>;
type Fails = 'void' | 'insert' | 'sequence' | 'put-back' | 'replacement' | 'resets';
interface Story {
  fails?: Fails[];
  /** The insert's failure: a refusal, or an answer that never came. */
  insertFailure?: typeof SEQUENCE_TAKEN | typeof FETCH_FAILED;
  /** A write whose answer is lost: it lands all the same. */
  landed?: Array<'void' | 'insert'>;
  /** What another hand does once the edit's void is in. */
  meanwhile?: (hit: Row, resets: Row[]) => void;
}

const HIT: Row = {
  id: 'ex-1',
  match_id: 'm1',
  sequence: 3,
  round_number: 1,
  voided: false,
  voided_reason: null,
  recorded_at: '2026-11-30T10:00:00.000Z',
};

/** One hit, Red's 3, on a bout in play. */
function editOn(story: Story) {
  const { db, hit } = editDatabase(story);
  const scoring = {
    recomputeMatchScore: vi.fn().mockResolvedValue({ redScore: 3, blueScore: 0 }),
    recomputeKeepingResult: vi.fn().mockResolvedValue({ redScore: 3, blueScore: 0 }),
    assertCorrectionLands: vi.fn().mockResolvedValue(undefined),
  };
  const service = new MatchesService(
    db as never,
    scoring as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { db, hit, scoring, edit: () => service.editExchange('ex-1', EDIT as never) };
}

const failed = () => supabaseChain({ data: null, error: FETCH_FAILED });

/**
 * The seeded double keeps its rows as they were, so each void and put-back that lands is written on
 * the row here: the filters of the next write then meet it.
 */
function editDatabase({
  fails = [],
  insertFailure = SEQUENCE_TAKEN,
  landed = [],
  meanwhile,
}: Story) {
  const hit: Row = { ...HIT };
  const exchanges: Row[] = [hit];
  const resets: Row[] = [];
  const db = mockSupabase({
    exchanges: { rows: exchanges, returning: { id: 'ex-2' } },
    matches: { rows: [{ id: 'm1', locked_at: null, match_rules: { ruleset_config: {} } }] },
    match_events: { rows: resets },
  });
  const real = db.service.from;
  // A write lands once its call is over (the double narrows on the row as it was), on the row its
  // filters name.
  let toWrite: { row: Row; lost: boolean } | null = null;
  const named = () =>
    db.writes.at(-1)?.filters.every(({ args: [column, is] }) => hit[column as string] === is);
  db.service.from = vi.fn((table: string) => {
    if (toWrite && (toWrite.lost || named())) {
      Object.assign(hit, toWrite.row);
      if (toWrite.row['voided']) meanwhile?.(hit, resets);
    }
    toWrite = null;
    if (table === 'match_events' && fails.includes('resets')) return failed();
    const chain = real(table);
    if (table !== 'exchanges') return chain;
    const { update, insert, select } = chain;
    chain.update = vi.fn((row: Row) => {
      const what = row['voided'] === false ? 'put-back' : 'void';
      const lost = fails.includes(what);
      if (!lost || landed.includes(what as 'void')) toWrite = { row, lost };
      return lost ? failed() : update(row);
    }) as never;
    chain.insert = vi.fn((row: Row) => {
      if (!fails.includes('insert')) return insert(row);
      if (landed.includes('insert')) exchanges.push({ id: 'ex-2', ...row });
      return supabaseChain({ data: null, error: insertFailure });
    }) as never;
    chain.select = vi.fn((columns: string) => {
      if (columns === 'sequence' && fails.includes('sequence')) return failed();
      const replacementRead = columns === '*' && hit['voided'] === true;
      return replacementRead && fails.includes('replacement') ? failed() : select(columns);
    }) as never;
    return chain;
  }) as never;
  return { db, hit };
}

/** The void and the put-back of an edit, each by its filters. */
const VOID_FILTERS = [
  { method: 'eq', args: ['id', 'ex-1'] },
  { method: 'eq', args: ['voided', false] },
];
const PUT_BACK_FILTERS = [
  { method: 'eq', args: ['id', 'ex-1'] },
  { method: 'eq', args: ['voided', true] },
  { method: 'eq', args: ['voided_reason', 'wrong side'] },
];
const REFUSED = { code: DATABASE_REFUSED_CODE, message: DATABASE_REFUSED_MESSAGE };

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
    const t = editOn({ fails: ['void'] });

    expect(await outcome(t.edit())).toEqual(new OwnWordsError('the write of exchanges: no code'));

    // The put-back asked for a void this edit wrote, and met none.
    expect(writesTo(t.db, 'exchanges').map(({ op, filters }) => [op, filters])).toEqual([
      ['update', PUT_BACK_FILTERS],
    ]);
    expect(t.hit['voided']).toBe(false);
    expect(t.scoring.recomputeMatchScore).not.toHaveBeenCalled();
    expect(t.scoring.recomputeKeepingResult).not.toHaveBeenCalled();
  });

  it('a void whose answer is lost is taken back: the hit still counts', async () => {
    const t = editOn({ fails: ['void'], landed: ['void'] });

    expect(await outcome(t.edit())).toEqual(new OwnWordsError('the write of exchanges: no code'));
    t.db.service.from('exchanges');

    expect(t.hit).toMatchObject({ voided: false, voided_reason: null });
    expect(t.scoring.recomputeKeepingResult).toHaveBeenCalledWith('m1');
  });

  it('a hit another edit voided since it was read is refused, and nothing replaces it', async () => {
    const t = editOn({});
    const asked = t.scoring.assertCorrectionLands;
    asked.mockImplementation(async () => {
      Object.assign(t.hit, { voided: true, voided_reason: 'the other edit' });
    });

    const error = await outcome(t.edit());

    expect((error as BadRequestException).getResponse()).toMatchObject({ code: 'already_voided' });
    expect(writesTo(t.db, 'exchanges').map(({ op, filters }) => [op, filters])).toEqual([
      ['update', VOID_FILTERS],
    ]);
    expect(t.hit['voided_reason']).toBe('the other edit');
  });

  it('an insert that fails puts the void back and scores the bout, then fails', async () => {
    const t = editOn({ fails: ['insert'] });

    const error = await outcome(t.edit());

    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toEqual(REFUSED);
    const [voided, putBack] = writesTo(t.db, 'exchanges');
    expect(voided?.row).toEqual({ voided: true, voided_reason: 'wrong side' });
    expect(voided?.filters).toEqual(VOID_FILTERS);
    expect(putBack?.op).toBe('update');
    expect(putBack?.row).toEqual({ voided: false, voided_reason: null });
    expect(putBack?.filters).toEqual(PUT_BACK_FILTERS);
    // The result kept: the sheet is what it was before the edit.
    expect(t.scoring.recomputeKeepingResult.mock.calls).toEqual([['m1']]);
    expect(t.scoring.recomputeMatchScore).not.toHaveBeenCalled();
    expect(captureApiException).not.toHaveBeenCalled();
  });

  it('a replacement that landed though its answer was lost is the edit: nothing is put back', async () => {
    const t = editOn({ fails: ['insert'], landed: ['insert'], insertFailure: FETCH_FAILED });

    await expect(t.edit()).resolves.toMatchObject({ id: 'ex-2', corrected_exchange_id: 'ex-1' });

    expect(t.hit['voided']).toBe(true);
    expect(writesTo(t.db, 'exchanges')).toHaveLength(1);
    expect(t.scoring.recomputeMatchScore).toHaveBeenCalledWith('m1');
  });

  it('a replacement that did not land is put back, as is one nobody can read', async () => {
    for (const fails of [['insert'], ['insert', 'replacement']] as Fails[][]) {
      vi.mocked(captureApiException).mockClear();
      const t = editOn({ fails, insertFailure: FETCH_FAILED });

      expect(await outcome(t.edit())).toEqual(new OwnWordsError('the write of exchanges: no code'));
      t.db.service.from('exchanges');

      expect(t.hit['voided']).toBe(false);
      expect(vi.mocked(captureApiException).mock.calls.map(([said]) => said)).toEqual(
        fails.includes('replacement') ? [new OwnWordsError('the read of exchanges: no code')] : [],
      );
    }
  });

  it('a hit undone by another hand meanwhile stays undone', async () => {
    const t = editOn({
      fails: ['insert'],
      meanwhile: (hit) => Object.assign(hit, { voided_reason: 'Last entry cleared' }),
    });

    await outcome(t.edit());
    t.db.service.from('exchanges');

    expect(t.hit).toMatchObject({ voided: true, voided_reason: 'Last entry cleared' });
    expect(t.scoring.recomputeKeepingResult).not.toHaveBeenCalled();
  });

  it('a bout reset meanwhile keeps the hit void, and a reset nobody can read loses no hit', async () => {
    const reset = (_: Row, resets: Row[]) =>
      resets.push({
        match_id: 'm1',
        type: 'reset_match',
        sequence: 9,
        occurred_at: '2026-11-30T11:00:00.000Z',
      });
    const t = editOn({ fails: ['insert'], meanwhile: reset });
    await outcome(t.edit());
    t.db.service.from('exchanges');
    expect(t.hit['voided']).toBe(true);
    expect(t.scoring.recomputeKeepingResult).not.toHaveBeenCalled();

    const unread = editOn({ fails: ['insert', 'resets'] });
    await outcome(unread.edit());
    unread.db.service.from('exchanges');
    expect(unread.hit['voided']).toBe(false);
  });

  it('a put-back that fails is logged and reported, and the insert still fails the edit', async () => {
    const t = editOn({ fails: ['insert', 'put-back'] });
    const logged = vi.mocked(Logger.prototype.error);

    const error = await outcome(t.edit());

    expect((error as BadRequestException).getResponse()).toEqual(REFUSED);
    expect(captureApiException).toHaveBeenCalledOnce();
    expect(vi.mocked(captureApiException).mock.calls[0]).toEqual([
      new OwnWordsError('the write of exchanges: no code'),
      { door: 'matches/exchange-edit' },
    ]);
    expect(logged.mock.calls.map(([line]) => String(line))).toContain(
      'the write of exchanges failed: no code',
    );
    // The bout is scored from its sheet as it stands, the old hit still void.
    expect(t.scoring.recomputeKeepingResult).toHaveBeenCalledWith('m1');
  });

  it('a score that cannot be read again after the put-back does not hide the insert failing', async () => {
    const t = editOn({ fails: ['insert'] });
    const logged = vi.mocked(Logger.prototype.error);
    logged.mockImplementation(() => undefined);
    const fault = new OwnWordsError('the read of exchanges: no code');
    t.scoring.recomputeKeepingResult.mockRejectedValue(fault);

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
    const t = editOn({ fails: ['sequence'] });

    expect(await outcome(t.edit())).toEqual(new OwnWordsError('the read of exchanges: no code'));

    expect(selectsFor(t.db.from, 'exchanges')).toEqual(['*', 'sequence']);
    expect(t.db.writes).toEqual([]);
    expect(t.scoring.assertCorrectionLands).not.toHaveBeenCalled();
  });
});
