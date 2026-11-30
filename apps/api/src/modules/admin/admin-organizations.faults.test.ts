import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { BadRequestException, Logger, NotFoundException } from '@nestjs/common';
import { AdminOrganizationsService } from './admin-organizations.service';
import { OwnWordsError } from '../../common/log-reason';
import { quietDatabaseLog } from '../../common/testing/quiet-database-log';
import {
  queriedTables,
  selectsFor,
  supabaseFrom,
  type ChainResult,
  type TableSeed,
} from '../../common/testing/supabase-chain';

/**
 * Ruling 1161: the platform admin's organisation doors that still hid a failed database call. A
 * fault is a 500 in our words, a refusal the 400 database_refused, a truly missing organisation
 * the 404; a failure that is not the database's is a 500 in our words, logged by its kind only.
 * (The main suite is `admin-organizations.service.test.ts`; this file keeps it under budget.)
 */

const OK: ChainResult = { data: null, error: null };
const FAULT: ChainResult = { data: null, error: { message: 'fetch to lea@example.com failed' } };
const REFUSED: ChainResult = { data: null, error: { message: 'dup', code: '23505' } };
const ORG = { id: 'org-1', name: 'Les Lames', slug: 'les-lames' };
const FOUND: ChainResult = { data: ORG, error: null };
// The member table in call order: the current owners, the demotion, the new owner's row, its write.
const OWNERS: ChainResult = { data: [{ user_id: 'old-owner' }], error: null };
const NO_OWNERS: ChainResult = { data: [], error: null };
// supabase-js never rejects: a rejecting audit insert is not a real shape, it stands for a throw
// that is not the database's (a bug), the only kind that can reach a catch-all's last branch.
const LEAKY = () => Promise.reject(new Error('fetch to lea@example.com failed'));

const mail = { sendMagicLink: vi.fn(), sendOwnerWelcomePassword: vi.fn() };
const auth = {
  getAuthAdminUser: vi.fn(),
  listAuthAdminUsers: vi.fn(),
  createAuthAdminUser: vi.fn(),
  deleteAuthAdminUser: vi.fn(),
};
const ACCOUNT = { id: 'user-new', email: 'lea@example.com', user_metadata: {} };

/** The service over tables routed by name; `audit` replaces the audit_log write when given. */
function serviceOver(byTable: Record<string, TableSeed>, audit?: () => Promise<unknown>) {
  const tables = supabaseFrom({ audit_log: OK, ...byTable });
  const from = vi.fn((table: string) =>
    table === 'audit_log' && audit ? { insert: vi.fn(audit) } : tables(table),
  );
  const generateLink = vi
    .fn()
    .mockResolvedValue({ data: { properties: { hashed_token: 'code-1' } }, error: null });
  const supabase = { service: { from, auth: { admin: { generateLink } } }, ...auth };
  const service = new AdminOrganizationsService(
    supabase as never,
    { resolveUsers: vi.fn().mockResolvedValue(new Map()) } as never,
    { leaguesHoldingResultsOf: vi.fn(), rerankAfterDelete: vi.fn() } as never,
    mail as never,
    { get: (_key: string, fallback?: string) => fallback } as never,
  );
  return { service, from: tables };
}

const failure = (call: Promise<unknown>) =>
  call.then(
    () => null,
    (e: unknown) => e,
  );

async function expectFault(call: Promise<unknown>, message: string) {
  const fault = await failure(call);
  expect(fault).toBeInstanceOf(OwnWordsError);
  expect((fault as Error).message).toBe(message);
}

function expectDatabaseRefusal(error: unknown) {
  expect(error).toBeInstanceOf(BadRequestException);
  expect((error as BadRequestException).getResponse()).toEqual({
    code: 'database_refused',
    message: 'The database refused this request.',
  });
}

/** Silences `level` and returns the lines the service wrote at it (not databaseFailed's own). */
function linesOf(level: 'error' | 'warn') {
  const spy = vi.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
  return () =>
    spy.mock.calls
      .filter((_, i) => (spy.mock.contexts[i] as { context?: string }).context !== 'Database')
      .map(([line]) => line as string);
}

beforeEach(() => {
  vi.clearAllMocks();
  quietDatabaseLog();
  vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  mail.sendMagicLink.mockResolvedValue(undefined);
  mail.sendOwnerWelcomePassword.mockResolvedValue(undefined);
  auth.getAuthAdminUser.mockResolvedValue({ ok: true, status: 200, data: ACCOUNT, detail: {} });
  auth.listAuthAdminUsers.mockResolvedValue({ ok: true, status: 200, data: { users: [] } });
  auth.createAuthAdminUser.mockResolvedValue({ ok: true, status: 200, data: ACCOUNT, detail: {} });
  auth.deleteAuthAdminUser.mockResolvedValue({ ok: true, status: 200, detail: {} });
});

afterEach(() => vi.restoreAllMocks());

describe('reassignOwner', () => {
  const DTO = { ownerUserId: 'user-new' };
  const assign = (members: ChainResult[], org: ChainResult = FOUND) =>
    serviceOver({ organizations: org, organization_members: members });

  it('a failed read or write is a fault in our words, never a 400 "Failed to assign"', async () => {
    const PROMOTE = { data: { user_id: 'user-new', role: 'admin' }, error: null };
    const cases: Array<[ChainResult, ChainResult[], string]> = [
      [FAULT, [OWNERS], 'the read of organizations: no code'],
      // The OKs after a fault: a queue repeats its last answer, which would mask a missing check.
      [FOUND, [FAULT, OK, OK], 'the read of organization_members: no code'],
      [FOUND, [OWNERS, FAULT], 'the write of organization_members: no code'],
      [FOUND, [OWNERS, OK, FAULT], 'the read of organization_members: no code'],
      [FOUND, [OWNERS, OK, OK, FAULT], 'the write of organization_members: no code'],
      [FOUND, [OWNERS, OK, PROMOTE, FAULT], 'the write of organization_members: no code'],
    ];
    for (const [org, members, message] of cases) {
      await expectFault(assign(members, org).service.reassignOwner('org-1', DTO, 'actor'), message);
    }
  });

  it('a refused membership is the 400 database_refused; only a missing organisation is the 404', async () => {
    const refused = assign([OWNERS, OK, OK, REFUSED]).service.reassignOwner('org-1', DTO, 'a');
    expectDatabaseRefusal(await failure(refused));
    const missing = await failure(assign([OWNERS], OK).service.reassignOwner('org-1', DTO, 'a'));
    expect(missing).toBeInstanceOf(NotFoundException);
  });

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

  it('any other failure is a 500 in our words, logged by its kind only', async () => {
    const errors = linesOf('error');
    const { service } = serviceOver(
      { organizations: FOUND, organization_members: [OWNERS, OK, OK, OK] },
      LEAKY,
    );
    await expectFault(
      service.reassignOwner('org-1', DTO, 'actor'),
      'the owner assignment of an organization failed',
    );
    expect(errors()).toEqual(['organization org-1 owner not assigned: Error']);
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

describe('a status change', () => {
  it('any failure that is not the database is a 500 in our words, never a 400', async () => {
    const errors = linesOf('error');
    const { service } = serviceOver({ organizations: OK }, LEAKY);
    await expectFault(
      service.reactivateOrganization('org-1', 'actor'),
      'the status change of an organization failed',
    );
    expect(errors()).toEqual(['organization org-1 status not changed: Error']);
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
      // The slug check, the insert, then the clean-up's delete.
      organizations: [OK, { data: { ...ORG, status: 'active' }, error: null }, FAULT],
      organization_members: { data: null, error: { message: 'connection reset' } },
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
});
