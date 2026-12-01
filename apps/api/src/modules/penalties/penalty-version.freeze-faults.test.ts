import { beforeEach, describe, expect, it, vi } from 'vitest';
import { captureApiException } from '../../common/observability/sentry';
import { quietDatabaseLog } from '../../common/testing/quiet-database-log';
import { mockSupabase, selectsFor, writesTo } from '../../common/testing/supabase-chain';
import { freezePenaltyRulesetVersion } from './penalty-version.util';

vi.mock('../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));

/**
 * The freeze of a pinned ruleset's version runs after the pin is saved, so its failures are
 * reported, never thrown. A version snapshotted already is told by the code, not by the text.
 */
const RULESET = { id: 'pr-1', built_in: false, version: '1.0.0', name: 'Cards' };
const FETCH_FAILED = { code: '', message: 'TypeError: fetch failed' };
const TAKEN = { code: '23505', message: 'Lyon' };
/** Its text says the words of a taken number; its code does not. */
const REFUSED = { code: '23503', message: 'duplicate key value violates unique constraint' };

const reports = () =>
  vi
    .mocked(captureApiException)
    .mock.calls.map(([fault, at]) => [(fault as Error).message, (at as { door: string }).door]);

async function freeze(versions: unknown[], ruleset: unknown = { data: RULESET, error: null }) {
  const db = mockSupabase({
    penalty_rulesets: ruleset as never,
    penalty_ruleset_versions: versions as never,
  });
  await freezePenaltyRulesetVersion({ service: db } as never, 'pr-1', 'user-1');
  return db;
}
const ops = (db: ReturnType<typeof mockSupabase>) =>
  writesTo(db, 'penalty_ruleset_versions').map((write) => write.op);
const answer = (error: unknown) => ({ data: null, error });

beforeEach(() => {
  quietDatabaseLog();
  vi.mocked(captureApiException).mockClear();
});

describe('freezePenaltyRulesetVersion, when the database refuses or fails', () => {
  it('a version snapshotted already is flagged, told by its code', async () => {
    const db = await freeze([answer(TAKEN), answer(null)]);

    expect(ops(db)).toEqual(['insert', 'update']);
    expect(writesTo(db, 'penalty_ruleset_versions')[1]!.row).toEqual({ is_frozen: true });
    expect(selectsFor(db.from, 'penalty_rulesets')).toEqual(['*, penalty_ruleset_entries(*)']);
    expect(reports()).toEqual([]);
  });

  it.each([
    ['refused for another reason', REFUSED, 'foreign_key_violation (23503)'],
    ['failed', FETCH_FAILED, 'no code'],
  ])('a snapshot %s is reported, and no flag is written', async (_, error, reason) => {
    const db = await freeze([answer(error), answer(null)]);

    expect(ops(db)).toEqual(['insert']);
    expect(reports()).toEqual([
      [`the write of penalty_ruleset_versions: ${reason}`, 'penalties/freeze'],
    ]);
  });

  it('a flag that fails is reported', async () => {
    await freeze([answer(TAKEN), answer(FETCH_FAILED)]);

    expect(reports()).toEqual([
      ['the write of penalty_ruleset_versions: no code', 'penalties/freeze'],
    ]);
  });

  it('a ruleset that cannot be read is reported, and nothing is written', async () => {
    const db = await freeze([answer(null)], answer(FETCH_FAILED));

    expect(ops(db)).toEqual([]);
    expect(reports()).toEqual([['the read of penalty_rulesets: no code', 'penalties/freeze']]);
  });
});
