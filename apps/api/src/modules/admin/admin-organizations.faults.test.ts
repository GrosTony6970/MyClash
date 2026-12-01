import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import type { ChainResult } from '../../common/testing/supabase-chain';
import {
  FAULT,
  OK,
  ORG,
  REFUSED,
  auth,
  expectDatabaseRefusal,
  expectFault,
  failure,
  leakyAudit,
  linesOf,
  resetDoubles,
  serviceOver,
} from './admin-organizations.fixtures';

/**
 * Ruling 1161: the platform admin's organisation doors that still hid a failed database call. A
 * fault is a 500 in our words, a refusal the 400 database_refused, a truly missing organisation
 * the 404; a failure that is not the database's is a 500 in our words, logged by its kind only.
 * (The main suite is `admin-organizations.service.test.ts`; the owner assignment has its own
 * file, `admin-organizations.owner.test.ts`.)
 */

beforeEach(() => {
  resetDoubles();
  quietFailedCalls();
});

afterEach(() => vi.restoreAllMocks());

describe('a status change', () => {
  it('any failure that is not the database is a 500 in our words, never a 400', async () => {
    const errors = linesOf('error');
    const { service } = serviceOver({ organizations: OK }, leakyAudit);
    await expectFault(
      service.reactivateOrganization('org-1', 'actor'),
      'the status change of an organization failed',
    );
    expect(errors()).toEqual(['organization org-1 status not changed: Error']);
  });

  // Best-effort by design (`insertAuditLog`), but the line names the code, never the text.
  it('a failed audit write does not fail the change, and is logged by its code', async () => {
    const warnings = linesOf('warn');
    const { service } = serviceOver({
      organizations: OK,
      audit_log: { data: null, error: { message: 'relation lea@example.com', code: '42P01' } },
    });
    await service.reactivateOrganization('org-1', 'actor');
    expect(warnings()).toEqual([
      'Could not write audit log for org.reactivate on organization:org-1: undefined_table (42P01)',
    ]);
  });
});

describe('updateOrganization', () => {
  it('a failed slug check is a fault, never "the slug is free"', async () => {
    const { service } = serviceOver({ organizations: FAULT });
    await expectFault(
      service.updateOrganization('org-1', { slug: 'les-lames' }, 'actor'),
      'the read of organizations: no code',
    );
  });

  it('with nothing to change, a failed read is a fault and only a missing row the 404', async () => {
    await expectFault(
      serviceOver({ organizations: FAULT }).service.updateOrganization('org-1', {}, 'actor'),
      'the read of organizations: no code',
    );
    const missing = await failure(
      serviceOver({ organizations: OK }).service.updateOrganization('org-1', {}, 'actor'),
    );
    expect(missing).toBeInstanceOf(NotFoundException);
  });

  // The slug is the table's only unique column: a 23505 is the slug taken since the check.
  it('a slug taken since the check is its own "already in use", other refusals the 400', async () => {
    const taken = await failure(
      serviceOver({ organizations: [OK, REFUSED] }).service.updateOrganization(
        'org-1',
        { slug: 'les-lames' },
        'actor',
      ),
    );
    expect(taken).toBeInstanceOf(BadRequestException);
    expect((taken as Error).message).toBe('Slug "les-lames" is already in use');
    const CHECK: ChainResult = { data: null, error: { message: 'x', code: '23514' } };
    const refused = serviceOver({ organizations: [OK, CHECK] }).service.updateOrganization(
      'org-1',
      { slug: 'les-lames' },
      'actor',
    );
    expectDatabaseRefusal(await failure(refused));
  });
});

describe('getOrganization', () => {
  it('a failed read of the audit log is a fault, never "no recent activity"', async () => {
    const org = { ...ORG, status: 'active', created_at: '2026-01-01', organization_members: [] };
    const { service } = serviceOver({
      organizations: { data: org, error: null },
      audit_log: FAULT,
    });
    await expectFault(service.getOrganization('org-1'), 'the read of audit_log: no code');
  });
});

describe('a failed create', () => {
  const dto = { name: 'Les Lames', slug: 'les-lames', ownerEmail: 'lea@example.com' };
  // The slug check, the insert, then the clean-up's delete.
  const MADE: ChainResult = { data: { ...ORG, status: 'active' }, error: null };
  const MEMBER_FAULT: ChainResult = { data: null, error: { message: 'connection reset' } };

  it('a refused insert that is not the slug is the 400 database_refused', async () => {
    const { service } = serviceOver({
      organizations: [OK, { data: null, error: { message: 'x', code: '23514' } }, OK],
    });
    expectDatabaseRefusal(await failure(service.createOrganizationWithOwner(dto as never, 'a')));
  });

  // The clean-up must not mask the first failure: the caller still gets it.
  it('a failed clean-up is logged by its code or kind, never dropped or quoted', async () => {
    const warnings = linesOf('warn');
    auth.deleteAuthAdminUser.mockRejectedValueOnce(new Error('gotrue said lea@example.com'));
    const { service } = serviceOver({
      organizations: [OK, MADE, FAULT],
      organization_members: MEMBER_FAULT,
    });
    await expectFault(
      service.createOrganizationWithOwner(dto as never, 'actor'),
      'the write of organization_members: no code',
    );
    expect(warnings()).toEqual([
      'Could not clean up organization org-1 after failed creation: no code',
      'Could not clean up organizer user user-new after failed creation: Error',
    ]);
  });

  it('a clean-up that throws is logged, the account still removed, the first failure kept', async () => {
    const errors = linesOf('error');
    let calls = 0;
    // The third organisations call is the clean-up's delete: it throws (a bug, see LEAKY).
    const { service } = serviceOver(
      { organizations: [OK, MADE], organization_members: MEMBER_FAULT },
      (table) => {
        if (table !== 'organizations' || ++calls !== 3) return undefined;
        throw new Error('bug near lea@example.com');
      },
    );
    await expectFault(
      service.createOrganizationWithOwner(dto as never, 'actor'),
      'the write of organization_members: no code',
    );
    expect(errors()).toEqual(['organization les-lames not cleaned up: Error']);
    expect(auth.deleteAuthAdminUser).toHaveBeenCalledWith('user-new');
  });
});

describe('a failed GoTrue call', () => {
  const answer = (status: number) => ({ ok: false, status, data: null, detail: {} });

  it('reading the new owner: GoTrue down is a 500 in our words, "no such account" the 400', async () => {
    const assign = () =>
      serviceOver({ organizations: { data: ORG, error: null } }).service.reassignOwner(
        'org-1',
        { ownerUserId: 'user-new' },
        'actor',
      );
    const errors = linesOf('error');
    // 401, 403: our own service key refused. It says nothing about the account.
    for (const status of [503, 429, 0, 401, 403]) {
      auth.getAuthAdminUser.mockResolvedValueOnce(answer(status));
      await expectFault(assign(), 'the read of an account failed');
    }
    expect(errors()).toEqual([
      'account not read: no code (503)',
      'account not read: no code (429)',
      'account not read: no code',
      'account not read: no code (401)',
      'account not read: no code (403)',
    ]);
    auth.getAuthAdminUser.mockResolvedValueOnce(answer(404));
    const missing = await failure(assign());
    expect(missing).toBeInstanceOf(BadRequestException);
    expect((missing as Error).message).toBe('User user-new not found');
  });

  it('making the new owner: GoTrue down is a 500 in our words, a refused address the 400', async () => {
    linesOf('error');
    const create = () =>
      serviceOver({ organizations: OK }).service.createOrganizationWithOwner(
        { name: 'Les Lames', slug: 'les-lames', ownerEmail: 'lea@example.com' } as never,
        'actor',
      );
    for (const status of [500, 401, 403, 404]) {
      auth.createAuthAdminUser.mockResolvedValueOnce(answer(status));
      await expectFault(create(), 'the creation of an account failed');
    }
    for (const status of [422, 400]) {
      auth.createAuthAdminUser.mockResolvedValueOnce(answer(status));
      const refused = await failure(create());
      expect(refused).toBeInstanceOf(BadRequestException);
      expect((refused as Error).message).toBe('Failed to create organizer account');
    }
  });
});
