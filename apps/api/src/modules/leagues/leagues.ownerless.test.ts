/** A new League always has its owner: one whose owner is not written is removed, and says so. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { captureApiException } from '../../common/observability/sentry';
import { failCall, LOST, lostOf, type FailingCall } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  mockSupabase,
  scopedTo,
  writesTo,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { LeaguesService } from './leagues.service';

vi.mock('../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));

function leaguesOver(fails: FailingCall, seeds: Record<string, TableSeed> = {}) {
  const db = mockSupabase({
    platform_roles: { rows: [] },
    leagues: { rows: [], returning: { id: 'league-1' } },
    league_user_roles: { rows: [] },
    league_organization_roles: { rows: [] },
    ...seeds,
  });
  failCall(db.from, fails);
  const orgs = { assertOrgRole: vi.fn(async () => undefined) };
  const service = new LeaguesService({ service: db.service } as never, orgs as never, {} as never);
  return {
    db,
    create: () =>
      service.create(
        {
          name: 'League',
          slug: 'league',
          seasonYear: 2027,
          ownerOrganizationId: 'club-1',
        } as never,
        'user-1',
      ),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  quietFailedCalls();
});
afterEach(() => vi.restoreAllMocks());

describe('a new League', () => {
  it.each(['league_user_roles', 'league_organization_roles'] as const)(
    'whose owner (%s) is not written is removed, and the failure is the answer',
    async (table) => {
      const { db, create } = leaguesOver({ table, verb: 'upsert' });

      await expect(create()).rejects.toThrow(lostOf(`the write of ${table}`));

      const undo = writesTo(db, 'leagues').at(-1);
      expect([undo?.op, scopedTo(undo, 'id')]).toEqual(['delete', 'league-1']);
      expect(captureApiException).not.toHaveBeenCalled();
    },
  );

  it('that is not removed either is reported, under the first failure', async () => {
    const { create } = leaguesOver(
      { table: 'leagues', verb: 'delete' },
      { league_user_roles: LOST },
    );

    await expect(create()).rejects.toThrow(lostOf('the write of league_user_roles'));

    const [reported] = vi.mocked(captureApiException).mock.calls[0]!;
    expect((reported as Error).message).toBe(lostOf('the write of leagues'));
  });

  it('with both owners is kept', async () => {
    const { db, create } = leaguesOver({ table: 'leagues', verb: 'delete' });

    await expect(create()).resolves.toMatchObject({ id: 'league-1' });

    expect(writesTo(db, 'leagues').map((write) => write.op)).toEqual(['insert']);
    expect(writesTo(db, 'league_organization_roles').map((write) => write.row)).toEqual([
      { league_id: 'league-1', organization_id: 'club-1', role: 'owner' },
    ]);
  });
});
