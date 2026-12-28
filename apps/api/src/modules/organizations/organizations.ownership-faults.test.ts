/**
 * Who belongs to a club, over a call that fails: a fault is never "not a member" or "could not look
 * up".
 */
import { BadRequestException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { failCall, LOST, lostOf, type FailingCall } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  mockSupabase,
  scopedTo,
  writesTo,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { OrganizationsService } from './organizations.service';

const OWNER = 'user-owner';

function clubs(fails: FailingCall, seeds: Record<string, TableSeed> = {}, accounts = {}) {
  const db = mockSupabase({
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

  // organization_members holds one row per person and club, so a second add met that key and
  // answered a server fault.
  const again = (user: string) => {
    const made = clubs({
      table: 'organization_members',
      verb: 'insert',
      answer: {
        data: null,
        error: {
          code: '23505',
          message:
            'duplicate key value violates unique constraint "organization_members_organization_id_user_id_key"',
        },
      },
    });
    const call = made.service.addMember('org-1', { userId: user, role: 'referee' } as never, OWNER);
    return { ...made, call };
  };

  it('added again gets the new role', async () => {
    const { db, call, asked } = again('user-member');

    await expect(call).resolves.toMatchObject({ user_id: 'user-member' });

    expect(asked()).toBe(true);
    const [write, ...others] = writesTo(db, 'organization_members');
    expect(others).toEqual([]);
    expect([write?.op, write?.row]).toEqual(['update', { role: 'referee' }]);
    expect([scopedTo(write, 'organization_id'), scopedTo(write, 'user_id')]).toEqual([
      'org-1',
      'user-member',
    ]);
  });

  it('who is the owner keeps the ownership, and the answer says so', async () => {
    const { db, call } = again(OWNER);

    const failure = await failureOf(call);

    expect(failure).toBeInstanceOf(BadRequestException);
    expect((failure as Error).message).toContain('The owner keeps their role');
    const [write] = writesTo(db, 'organization_members');
    expect(write?.filters).toContainEqual({ method: 'neq', args: ['role', 'owner'] });
  });

  it('who is new is written once', async () => {
    const { db, service } = clubs(
      { table: 'x', verb: 'select' },
      {
        organization_members: {
          rows: [{ organization_id: 'org-1', user_id: OWNER, role: 'owner' }],
          returning: { id: 'm-1' },
        },
      },
    );

    await service.addMember('org-1', { userId: 'user-new', role: 'editor' } as never, OWNER);

    expect(writesTo(db, 'organization_members').map((write) => [write.op, write.row])).toEqual([
      ['insert', { organization_id: 'org-1', user_id: 'user-new', role: 'editor' }],
    ]);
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
