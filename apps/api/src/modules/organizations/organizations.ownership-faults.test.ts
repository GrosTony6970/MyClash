/**
 * Who owns a club, over a call that fails: no club is left with no owner, and a fault is never "the
 * slug is free", "not a member" or "could not look up".
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { captureApiException } from '../../common/observability/sentry';
import { failCall, LOST, lostOf, type FailingCall } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  mockSupabase,
  scopedTo,
  writesTo,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { OrganizationsService } from './organizations.service';

vi.mock('../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));

const OWNER = 'user-owner';
const CLUB = { id: 'org-1', slug: 'les-lames', status: 'pending_approval' };

function clubs(fails: FailingCall, seeds: Record<string, TableSeed> = {}, accounts = {}) {
  const db = mockSupabase({
    organizations: { rows: [], returning: CLUB },
    organization_members: {
      rows: [
        { organization_id: 'org-1', user_id: OWNER, role: 'owner' },
        { organization_id: 'org-1', user_id: 'user-member', role: 'editor' },
      ],
    },
    platform_roles: { rows: [] },
    ...seeds,
  });
  const asked = failCall(db.from, fails);
  return {
    db,
    asked,
    service: new OrganizationsService({ service: db.service, ...accounts } as never),
  };
}

const NEW = { name: 'Les Lames', slug: 'les-lames' } as never;
const failureOf = (call: Promise<unknown>) =>
  call.then(
    (answer) => answer,
    (failure: unknown) => failure,
  );

beforeEach(() => {
  vi.clearAllMocks();
  quietFailedCalls();
});
afterEach(() => vi.restoreAllMocks());

describe('a new club', () => {
  it('whose owner is not written is removed, and the failure is the answer', async () => {
    const { db, service, asked } = clubs({ table: 'organization_members', verb: 'insert' });

    const failure = await failureOf(service.create(NEW, OWNER));

    expect(asked()).toBe(true);
    expect((failure as Error).message).toBe(lostOf('the write of organization_members'));
    const undo = writesTo(db, 'organizations').at(-1);
    expect([undo?.op, scopedTo(undo, 'id')]).toEqual(['delete', 'org-1']);
    expect(captureApiException).not.toHaveBeenCalled();
  });

  it('that is not removed either is reported, under the first failure', async () => {
    const { service } = clubs(
      { table: 'organizations', verb: 'delete' },
      { organization_members: LOST },
    );

    const failure = await failureOf(service.create(NEW, OWNER));

    expect((failure as Error).message).toBe(lostOf('the write of organization_members'));
    const [reported] = vi.mocked(captureApiException).mock.calls[0]!;
    expect((reported as Error).message).toBe(lostOf('the write of organizations'));
  });

  it('whose owner is written is kept', async () => {
    const { db, service } = clubs({ table: 'organizations', verb: 'delete' });

    await expect(service.create(NEW, OWNER)).resolves.toMatchObject({ id: 'org-1' });

    expect(writesTo(db, 'organization_members').map((write) => write.row)).toEqual([
      { organization_id: 'org-1', user_id: OWNER, role: 'owner' },
    ]);
    expect(writesTo(db, 'organizations').map((write) => write.op)).toEqual(['insert']);
  });

  it('is not made when its slug cannot be read', async () => {
    const { db, service } = clubs({ table: 'organizations', verb: 'select', columns: 'id' });

    const failure = await failureOf(service.create(NEW, OWNER));

    expect((failure as Error).message).toBe(lostOf('the read of organizations'));
    expect(db.writes).toEqual([]);
  });
});

describe('a member', () => {
  it('whose row cannot be read is not "not a member"', async () => {
    const { db, service, asked } = clubs({
      table: 'organization_members',
      verb: 'select',
      columns: 'role',
      nth: 2,
    });

    const failure = await failureOf(service.removeMember('org-1', 'user-member', OWNER));

    expect(asked()).toBe(true);
    expect((failure as Error).message).toBe(lostOf('the read of organization_members'));
    expect(db.writes).toEqual([]);
  });

  // A super admin must not be a member of a club: "not read" is not "not one".
  it('whose platform role cannot be read is not added', async () => {
    const { db, service } = clubs({ table: 'x', verb: 'select' }, { platform_roles: LOST });

    const failure = await failureOf(
      service.addMember('org-1', { userId: 'user-new', role: 'editor' } as never, OWNER),
    );

    expect((failure as Error).message).toBe(lostOf('the read of platform_roles'));
    expect(db.writes).toEqual([]);
  });

  it('looked up by address over an account list that fails: a fault', async () => {
    const listAuthAdminUsers = vi.fn().mockResolvedValue({ ok: false, status: 503, data: null });
    const { service } = clubs({ table: 'x', verb: 'select' }, {}, { listAuthAdminUsers });

    const failure = await failureOf(
      service.addMember('org-1', { email: 'someone@example.org', role: 'editor' } as never, OWNER),
    );

    expect(failure).toBeInstanceOf(OwnWordsError);
    expect((failure as Error).message).toBe('the list of accounts failed');
  });
});
