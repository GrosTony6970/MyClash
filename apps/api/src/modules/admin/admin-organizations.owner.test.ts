import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  queriedTables,
  scopedTo,
  selectsFor,
  type ChainResult,
  type RecordedWrite,
} from '../../common/testing/supabase-chain';
import {
  FAULT,
  FOUND,
  OK,
  REFUSED,
  auth,
  expectDatabaseRefusal,
  expectFault,
  failure,
  leakyAudit,
  linesOf,
  mail,
  resetDoubles,
  serviceOver,
} from './admin-organizations.fixtures';

/**
 * An organisation's owner assignment (`reassignOwner`). Ruling 1161: each read and write answers a
 * fault in our words, never a 400 "Failed to assign". Ruling 1169: the new owner is written first,
 * then the old one steps down; a failure puts back what was written, newest first, and removes an
 * account this call made. Each undo logs its own failure in our words; the caller still gets the
 * first failure.
 */

const DTO = { ownerUserId: 'user-new' };
const OWNERS: ChainResult = { data: [{ user_id: 'old-owner' }], error: null };
const TWO: ChainResult = { data: [{ user_id: 'owner-a' }, { user_id: 'owner-b' }], error: null };
const NO_OWNERS: ChainResult = { data: [], error: null };
const ADMIN_MEMBER: ChainResult = { data: { user_id: 'user-new', role: 'admin' }, error: null };
/** A put-back that restored the row: the update answers it (`select('user_id')`). */
const back = (userId: string): ChainResult => ({ data: [{ user_id: userId }], error: null });

// The member table in call order: the current owners, the new owner's row, its write, each
// demotion, then the undos. A queue repeats its last answer: each case spells every call out.
const assign = (members: ChainResult[], org: ChainResult = FOUND) =>
  serviceOver({ organizations: org, organization_members: members });

/** The membership writes, as `insert owner user`, `update admin user` or `delete user`. */
const memberWrites = (writes: RecordedWrite[]) =>
  writes
    .filter((write) => write.table === 'organization_members')
    .map((write) => {
      const row = write.row as { role?: string; user_id?: string } | undefined;
      const user = String(scopedTo(write, 'user_id') ?? row?.user_id);
      return [write.op, row?.role, user].filter(Boolean).join(' ');
    });

beforeEach(() => {
  resetDoubles();
  quietFailedCalls();
});

afterEach(() => vi.restoreAllMocks());

describe('reassignOwner — a failed read or write', () => {
  it('is a fault in our words, never a 400 "Failed to assign"', async () => {
    const cases: Array<[ChainResult, ChainResult[], string]> = [
      [FAULT, [OWNERS], 'the read of organizations: no code'],
      [FOUND, [FAULT, OK, OK, OK], 'the read of organization_members: no code'],
      [FOUND, [OWNERS, FAULT, OK, OK], 'the read of organization_members: no code'],
      [FOUND, [OWNERS, OK, FAULT, OK], 'the write of organization_members: no code'],
      [FOUND, [OWNERS, ADMIN_MEMBER, FAULT, OK], 'the write of organization_members: no code'],
      [FOUND, [OWNERS, OK, OK, FAULT, OK], 'the write of organization_members: no code'],
    ];
    for (const [org, members, message] of cases) {
      await expectFault(assign(members, org).service.reassignOwner('org-1', DTO, 'actor'), message);
    }
  });

  it('a refused membership is the 400 database_refused; only a missing organisation is the 404', async () => {
    const refused = assign([OWNERS, OK, REFUSED, OK]).service.reassignOwner('org-1', DTO, 'a');
    expectDatabaseRefusal(await failure(refused));
    const missing = await failure(assign([OWNERS], OK).service.reassignOwner('org-1', DTO, 'a'));
    expect(missing).toBeInstanceOf(NotFoundException);
  });
});

describe('reassignOwner — the order of the writes, and their undo (ruling 1169)', () => {
  it('writes the new owner before the old one steps down', async () => {
    const { service, writes } = assign([OWNERS, OK, OK, OK]);
    await service.reassignOwner('org-1', DTO, 'actor');
    expect(memberWrites(writes)).toEqual(['insert owner user-new', 'update admin old-owner']);
  });

  it('a failed step-down puts the old owner back, then removes the new membership', async () => {
    const { service, writes } = assign([OWNERS, OK, OK, FAULT, back('old-owner'), OK]);
    await expectFault(
      service.reassignOwner('org-1', DTO, 'actor'),
      'the write of organization_members: no code',
    );
    expect(memberWrites(writes)).toEqual([
      'insert owner user-new',
      'update admin old-owner',
      'update owner old-owner',
      'delete user-new',
    ]);
  });

  // The step-down landed and its answer was lost: the put-back is what gives the owner back.
  it('a step-down whose answer was lost, its put-back failing too: the new owner is kept', async () => {
    const { service, writes } = assign([OWNERS, OK, OK, FAULT, FAULT, OK]);
    await expectFault(
      service.reassignOwner('org-1', DTO, 'actor'),
      'the write of organization_members: no code',
    );
    expect(memberWrites(writes)).toEqual([
      'insert owner user-new',
      'update admin old-owner',
      'update owner old-owner',
    ]);
  });

  it('two old owners: the first steps down, the second fails, the first put-back fails: never none', async () => {
    const errors = linesOf('error');
    const { service, writes } = assign([TWO, OK, OK, OK, FAULT, back('owner-b'), FAULT, OK]);
    await expectFault(
      service.reassignOwner('org-1', DTO, 'actor'),
      'the write of organization_members: no code',
    );
    expect(memberWrites(writes)).toEqual([
      'insert owner user-new',
      'update admin owner-a',
      'update admin owner-b',
      'update owner owner-b',
      'update owner owner-a',
    ]);
    expect(errors()).toEqual([
      'organization org-1 membership of owner-a not put back: no code',
      'organization org-1 new owner kept: an old owner is not back',
    ]);
  });

  it('a failed step-down gives a promoted member back the role they had', async () => {
    const { service, writes, from } = assign([
      OWNERS,
      ADMIN_MEMBER,
      back('user-new'),
      FAULT,
      back('old-owner'),
      back('user-new'),
    ]);
    await expectFault(
      service.reassignOwner('org-1', DTO, 'actor'),
      'the write of organization_members: no code',
    );
    expect(memberWrites(writes)).toEqual([
      'update owner user-new',
      'update admin old-owner',
      'update owner old-owner',
      'update admin user-new',
    ]);
    // The owners, the member's row, the promotion's confirmation, then the two put-backs'.
    expect(selectsFor(from, 'organization_members')).toEqual([
      'user_id',
      'user_id, role',
      'user_id',
      'user_id',
      'user_id',
    ]);
  });

  // The present owner removes Bob between the read of his role and his promotion: the update
  // matches no row and answers no error. Taken as done, Anna stepped down and nobody was left.
  it('a promotion that matches no row makes the new owner a member again, before any step-down', async () => {
    const NONE: ChainResult = { data: [], error: null };
    const { service, writes } = assign([OWNERS, ADMIN_MEMBER, NONE, OK, OK]);
    await service.reassignOwner('org-1', DTO, 'actor');
    expect(memberWrites(writes)).toEqual([
      'update owner user-new',
      'insert owner user-new',
      'update admin old-owner',
    ]);
  });

  it('a promotion that matches no row, its insert refused: nobody steps down', async () => {
    const NONE: ChainResult = { data: [], error: null };
    const { service, writes } = assign([OWNERS, ADMIN_MEMBER, NONE, REFUSED]);
    expectDatabaseRefusal(await failure(service.reassignOwner('org-1', DTO, 'actor')));
    expect(memberWrites(writes)).toEqual(['update owner user-new', 'insert owner user-new']);
  });

  it('its undo removes the membership it made, when the step-down then fails', async () => {
    const NONE: ChainResult = { data: [], error: null };
    const { service, writes } = assign([
      OWNERS,
      ADMIN_MEMBER,
      NONE,
      OK,
      FAULT,
      back('old-owner'),
      OK,
    ]);
    await failure(service.reassignOwner('org-1', DTO, 'actor'));
    expect(memberWrites(writes).slice(2)).toEqual([
      'update admin old-owner',
      'update owner old-owner',
      'delete user-new',
    ]);
  });

  it('puts back newest first: the old owners, then the new membership', async () => {
    const puts = [back('owner-b'), back('owner-a')];
    const { service, writes } = assign([TWO, OK, OK, OK, FAULT, ...puts, OK]);
    await expectFault(
      service.reassignOwner('org-1', DTO, 'actor'),
      'the write of organization_members: no code',
    );
    expect(memberWrites(writes)).toEqual([
      'insert owner user-new',
      'update admin owner-a',
      'update admin owner-b',
      'update owner owner-b',
      'update owner owner-a',
      'delete user-new',
    ]);
  });

  it('a failure after the writes puts them all back, and removes the account it made', async () => {
    const errors = linesOf('error');
    const { service, writes } = serviceOver(
      { organizations: FOUND, organization_members: [OWNERS, OK, OK, OK, back('old-owner'), OK] },
      leakyAudit,
    );
    await expectFault(
      service.reassignOwner('org-1', { ownerEmail: 'lea@example.com' }, 'actor'),
      'the owner assignment of an organization failed',
    );
    expect(memberWrites(writes).slice(2)).toEqual(['update owner old-owner', 'delete user-new']);
    expect(auth.deleteAuthAdminUser).toHaveBeenCalledWith('user-new');
    expect(errors()).toEqual(['organization org-1 owner not assigned: Error']);
  });

  it("an undo's own failure is logged in our words, and never replaces the first", async () => {
    const errors = linesOf('error');
    const { service } = assign([OWNERS, OK, OK, FAULT, back('old-owner'), FAULT]);
    await expectFault(
      service.reassignOwner('org-1', DTO, 'actor'),
      'the write of organization_members: no code',
    );
    expect(errors()).toEqual(['organization org-1 membership of user-new not put back: no code']);
  });

  // Two owners after a double failure is accepted and logged; none is not.
  it('an old owner not put back keeps the new owner: the organisation never ends with none', async () => {
    const errors = linesOf('error');
    // The old owner steps down, the audit write throws, the old owner's put-back fails.
    const { service, writes } = serviceOver(
      { organizations: FOUND, organization_members: [OWNERS, OK, OK, OK, FAULT, OK] },
      leakyAudit,
    );
    await expectFault(
      service.reassignOwner('org-1', DTO, 'actor'),
      'the owner assignment of an organization failed',
    );
    expect(memberWrites(writes)).toEqual([
      'insert owner user-new',
      'update admin old-owner',
      'update owner old-owner',
    ]);
    expect(errors()).toEqual([
      'organization org-1 membership of old-owner not put back: no code',
      'organization org-1 new owner kept: an old owner is not back',
      'organization org-1 owner not assigned: Error',
    ]);
  });

  // PostgREST answers an update that matched no row with no error: only a confirmed row is back.
  it('a put-back that matches no row is not "back": the new owner is kept', async () => {
    const errors = linesOf('error');
    const NONE: ChainResult = { data: [], error: null };
    const { service, writes, from } = serviceOver(
      { organizations: FOUND, organization_members: [OWNERS, OK, OK, OK, NONE, OK] },
      leakyAudit,
    );
    await expectFault(
      service.reassignOwner('org-1', DTO, 'actor'),
      'the owner assignment of an organization failed',
    );
    expect(memberWrites(writes)).not.toContain('delete user-new');
    // The owners read, the new owner's row, then the put-back's confirmation.
    expect(selectsFor(from, 'organization_members')).toEqual([
      'user_id',
      'user_id, role',
      'user_id',
    ]);
    expect(errors()).toEqual([
      'organization org-1 membership of old-owner not put back: no membership matched',
      'organization org-1 new owner kept: an old owner is not back',
      'organization org-1 owner not assigned: Error',
    ]);
  });

  it('an undo that throws is logged by its kind; the kept new owner keeps its account', async () => {
    const errors = linesOf('error');
    let calls = 0;
    // The fifth member call is the first undo (the old owner back): it throws.
    const { service, writes } = serviceOver(
      { organizations: FOUND, organization_members: [OWNERS, OK, OK, OK, OK, OK] },
      (table) => {
        if (table === 'audit_log') return leakyAudit(table);
        if (table !== 'organization_members' || ++calls !== 5) return undefined;
        throw new Error('bug near lea@example.com');
      },
    );
    await expectFault(
      service.reassignOwner('org-1', { ownerEmail: 'lea@example.com' }, 'actor'),
      'the owner assignment of an organization failed',
    );
    expect(errors()).toEqual([
      'organization org-1 owner change not undone: Error',
      'organization org-1 new owner kept: an old owner is not back',
      'organization org-1 owner not assigned: Error',
    ]);
    expect(memberWrites(writes)).not.toContain('delete user-new');
    expect(auth.deleteAuthAdminUser).not.toHaveBeenCalled();
  });
});

describe('reassignOwner — the read and the mails', () => {
  // One read before any write: a failure after the ownership changed would answer a 500 for a
  // change that was saved. The emails carry the name and slug that read found.
  it('reads the organisation once, before any write, and mails its name and slug', async () => {
    const { service, from } = assign([NO_OWNERS, OK, OK]);
    await service.reassignOwner('org-1', { ownerEmail: 'lea@example.com' }, 'actor');
    expect(selectsFor(from, 'organizations')).toEqual(['id, name, slug']);
    expect(queriedTables(from)[0]).toBe('organizations');
    expect(mail.sendMagicLink).toHaveBeenCalledWith(
      expect.objectContaining({ magicLink: expect.stringContaining('next=%2Forg%2Fles-lames') }),
    );
    expect(mail.sendOwnerWelcomePassword).toHaveBeenCalledWith(
      expect.objectContaining({
        orgName: 'Les Lames',
        orgUrl: expect.stringMatching(/les-lames$/),
      }),
    );
  });

  it('a mail that fails is logged by its kind, never its text', async () => {
    const warnings = linesOf('warn');
    mail.sendMagicLink.mockRejectedValueOnce(new Error('smtp refused lea@example.com'));
    mail.sendOwnerWelcomePassword.mockRejectedValueOnce(new Error('smtp refused lea@example.com'));
    const { service } = assign([NO_OWNERS, OK, OK]);
    await service.reassignOwner('org-1', { ownerEmail: 'lea@example.com' }, 'actor');
    expect(warnings()).toEqual([
      'Could not send organizer magic link for l***@e***: Error',
      'Could not send owner welcome-password email to l***@e***: Error',
    ]);
  });
});
