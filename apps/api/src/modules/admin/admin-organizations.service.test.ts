import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BadRequestException, ConflictException, Logger, NotFoundException } from '@nestjs/common';
import { AdminOrganizationsService } from './admin-organizations.service';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';

/** A refusal the database names: our 400 `database_refused`, never the database's text. */
function expectDatabaseRefusal(error: unknown) {
  expect(error).toBeInstanceOf(BadRequestException);
  expect((error as BadRequestException).getResponse()).toEqual({
    code: 'database_refused',
    message: 'The database refused this request.',
  });
}

// ── Mocks ──────────────────────────────────────────────────────────────────

const fromMock = vi.fn();
const authAdminMock = {
  listUsers: vi.fn(),
  createUser: vi.fn(),
  deleteUser: vi.fn(),
  generateLink: vi.fn(),
};
const listAuthAdminUsersMock = vi.fn();
const createAuthAdminUserMock = vi.fn();
const deleteAuthAdminUserMock = vi.fn();
const getAuthAdminUserMock = vi.fn();
const mockMail = { sendMagicLink: vi.fn(), sendOwnerWelcomePassword: vi.fn() };
const mockConfig = { get: vi.fn((_key: string, fallback?: string) => fallback ?? 'myclash.fr') };

const mockSupabase = {
  service: { from: fromMock, auth: { admin: authAdminMock } },
  anon: {},
  listAuthAdminUsers: listAuthAdminUsersMock,
  createAuthAdminUser: createAuthAdminUserMock,
  deleteAuthAdminUser: deleteAuthAdminUserMock,
  getAuthAdminUser: getAuthAdminUserMock,
};

type ChainResult = { data: unknown; error: unknown };

/**
 * Creates a mock Supabase query chain.
 * Returns a plain object (NOT a Promise) so spreading it is ESLint-safe.
 * For `await chain` patterns, the service uses `.maybeSingle()` / `.single()`
 * as terminal calls — those return Promises.
 *
 * For `const { data, error } = await q` where `q` is the chain itself
 * (no terminal call), we use a real Promise via `Object.assign` but only
 * in the admin service's `listOrganizations`.
 */
function makeChain(result: ChainResult) {
  const chain = {
    select: vi.fn() as ReturnType<typeof vi.fn>,
    eq: vi.fn() as ReturnType<typeof vi.fn>,
    ilike: vi.fn() as ReturnType<typeof vi.fn>,
    update: vi.fn() as ReturnType<typeof vi.fn>,
    insert: vi.fn() as ReturnType<typeof vi.fn>,
    delete: vi.fn() as ReturnType<typeof vi.fn>,
    upsert: vi.fn() as ReturnType<typeof vi.fn>,
    order: vi.fn() as ReturnType<typeof vi.fn>,
    limit: vi.fn() as ReturnType<typeof vi.fn>,
    maybeSingle: vi.fn().mockResolvedValue(result),
    single: vi.fn().mockResolvedValue(result),
  };
  chain.select.mockReturnValue(chain);
  chain.eq.mockReturnValue(chain);
  chain.ilike.mockReturnValue(chain);
  chain.update.mockReturnValue(chain);
  chain.insert.mockReturnValue(chain);
  chain.delete.mockReturnValue(chain);
  chain.upsert.mockReturnValue(chain);
  chain.order.mockReturnValue(chain);
  chain.limit.mockReturnValue(chain);
  return chain;
}

/**
 * Creates a chain that is also awaitable (resolves to `result`).
 * Used for `await q` patterns where no terminal method is called.
 * The Promise is assigned via Object.assign — NOT spread — so ESLint is happy.
 */
function makeAwaitableChain(result: ChainResult) {
  const promise = Promise.resolve(result);
  const chain = Object.assign(promise, {
    select: vi.fn(),
    eq: vi.fn(),
    ilike: vi.fn(),
    update: vi.fn(),
    insert: vi.fn(),
    delete: vi.fn(),
    upsert: vi.fn(),
    order: vi.fn(),
    limit: vi.fn(),
    in: vi.fn(),
    maybeSingle: vi.fn().mockResolvedValue(result),
    single: vi.fn().mockResolvedValue(result),
  });
  for (const key of [
    'select',
    'eq',
    'ilike',
    'update',
    'insert',
    'delete',
    'upsert',
    'order',
    'limit',
    'in',
  ]) {
    (chain as unknown as Record<string, unknown>)[key] = vi.fn().mockReturnValue(chain);
  }
  return chain;
}

const mockLeagues = { leaguesHoldingResultsOf: vi.fn(), rerankAfterDelete: vi.fn() };

// ── Tests ──────────────────────────────────────────────────────────────────

describe('AdminOrganizationsService', () => {
  let service: AdminOrganizationsService;

  beforeEach(() => {
    vi.clearAllMocks();
    listAuthAdminUsersMock.mockResolvedValue({
      ok: true,
      status: 200,
      data: { users: [] },
      detail: { users: [] },
    });
    createAuthAdminUserMock.mockResolvedValue({
      ok: true,
      status: 200,
      data: { id: 'user-new', email: 'owner@example.com' },
      detail: { id: 'user-new', email: 'owner@example.com' },
    });
    deleteAuthAdminUserMock.mockResolvedValue({
      ok: true,
      status: 200,
      data: {},
      detail: {},
    });
    authAdminMock.generateLink.mockResolvedValue({
      data: { properties: { hashed_token: 'code-1' } },
      error: null,
    });
    mockMail.sendMagicLink.mockResolvedValue(undefined);
    mockMail.sendOwnerWelcomePassword.mockResolvedValue(undefined);
    fromMock.mockReturnValue(makeChain({ data: null, error: null }));
    mockLeagues.leaguesHoldingResultsOf.mockResolvedValue([]);
    mockLeagues.rerankAfterDelete.mockResolvedValue(undefined);
    service = new AdminOrganizationsService(
      mockSupabase as never,
      { resolveUsers: vi.fn().mockResolvedValue(new Map()) } as never,
      mockLeagues as never,
      mockMail as never,
      mockConfig as never,
    );
  });

  describe('createOrganizationWithOwner', () => {
    it('creates a new auth user, organization, owner membership, audit log, and magic link', async () => {
      const orgChain = makeChain({
        data: { id: 'org-1', name: 'Lyon AMHE', slug: 'lyon-amhe', status: 'active' },
        error: null,
      });
      const slugCheckChain = makeChain({ data: null, error: null });
      const memberChain = { insert: vi.fn().mockResolvedValue({ data: null, error: null }) };
      const auditChain = { insert: vi.fn().mockResolvedValue({ data: null, error: null }) };
      let orgCall = 0;

      fromMock.mockImplementation((table: string) => {
        if (table === 'organizations') {
          orgCall += 1;
          return orgCall === 1 ? slugCheckChain : orgChain;
        }
        if (table === 'organization_members') return memberChain;
        if (table === 'audit_log') return auditChain;
        return makeChain({ data: null, error: null });
      });

      const result = await service.createOrganizationWithOwner(
        {
          name: 'Lyon AMHE',
          slug: 'lyon-amhe',
          ownerEmail: 'OWNER@example.com',
          ownerDisplayName: 'Owner Name',
        },
        'actor-user',
      );

      expect(listAuthAdminUsersMock).toHaveBeenCalledWith(1, 1000);
      expect(createAuthAdminUserMock).toHaveBeenCalledWith(
        expect.objectContaining({
          email: 'owner@example.com',
          email_confirm: true,
          user_metadata: { display_name: 'Owner Name' },
        }),
      );
      expect(result.organization).toEqual({
        id: 'org-1',
        name: 'Lyon AMHE',
        slug: 'lyon-amhe',
        status: 'active',
      });
      expect(result.owner).not.toBeNull();
      expect(result.owner!.created).toBe(true);
      expect(result.owner!.temporaryPassword).toEqual(expect.any(String));
      expect(memberChain.insert).toHaveBeenCalledWith({
        organization_id: 'org-1',
        user_id: 'user-new',
        role: 'owner',
      });
      expect(auditChain.insert).toHaveBeenCalledWith(
        expect.objectContaining({
          actor_user_id: 'actor-user',
          action: 'org.create_with_owner',
          entity_type: 'organization',
          entity_id: 'org-1',
        }),
      );
      // The sign-in door, then her club's page: never GoTrue's own link (ruling 303).
      expect(mockMail.sendMagicLink).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          magicLink:
            'https://api.myclash.localhost/api/v1/auth/callback?type=login&next=%2Forg%2Flyon-amhe&token_hash=code-1',
        }),
      );
      expect(result.magicLinkSent).toBe(true);
      // The welcome email carries the credential, so it has to carry the SAME
      // one the caller was handed — an owner mailed a different password than
      // the console shows cannot sign in, and neither value is recoverable.
      expect(mockMail.sendOwnerWelcomePassword).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'owner@example.com',
          displayName: 'Owner Name',
          orgName: 'Lyon AMHE',
          temporaryPassword: result.owner!.temporaryPassword,
          loginUrl: 'https://admin.myclash.localhost/login',
          orgUrl: 'https://admin.myclash.localhost/org/lyon-amhe',
        }),
      );
      expect(authAdminMock.listUsers).not.toHaveBeenCalled();
      expect(authAdminMock.createUser).not.toHaveBeenCalled();
    });

    it('reuses an existing organizer user without returning or resetting a password', async () => {
      listAuthAdminUsersMock.mockResolvedValue({
        ok: true,
        status: 200,
        data: { users: [{ id: 'user-existing', email: 'owner@example.com' }] },
        detail: { users: [{ id: 'user-existing', email: 'owner@example.com' }] },
      });
      const orgChain = makeChain({
        data: { id: 'org-2', name: 'Existing Org', slug: 'existing-org', status: 'active' },
        error: null,
      });
      const slugCheckChain = makeChain({ data: null, error: null });
      const memberChain = { insert: vi.fn().mockResolvedValue({ data: null, error: null }) };
      let orgCall = 0;

      fromMock.mockImplementation((table: string) => {
        if (table === 'organizations') {
          orgCall += 1;
          return orgCall === 1 ? slugCheckChain : orgChain;
        }
        if (table === 'organization_members') return memberChain;
        if (table === 'audit_log')
          return { insert: vi.fn().mockResolvedValue({ data: null, error: null }) };
        return makeChain({ data: null, error: null });
      });

      const result = await service.createOrganizationWithOwner(
        {
          name: 'Existing Org',
          slug: 'existing-org',
          ownerEmail: 'owner@example.com',
        },
        'actor-user',
      );

      expect(createAuthAdminUserMock).not.toHaveBeenCalled();
      expect(authAdminMock.createUser).not.toHaveBeenCalled();
      expect(result.owner).toEqual({
        userId: 'user-existing',
        email: 'owner@example.com',
        created: false,
      });
      expect(memberChain.insert).toHaveBeenCalledWith({
        organization_id: 'org-2',
        user_id: 'user-existing',
        role: 'owner',
      });
    });

    it('rejects reserved or taken slugs', async () => {
      await expect(
        service.createOrganizationWithOwner(
          {
            name: 'Admin Org',
            slug: 'admin',
            ownerEmail: 'owner@example.com',
          },
          'actor',
        ),
      ).rejects.toThrow('reserved');

      fromMock.mockReturnValue(makeChain({ data: { id: 'org-existing' }, error: null }));

      await expect(
        service.createOrganizationWithOwner(
          {
            name: 'Taken Org',
            slug: 'taken-org',
            ownerEmail: 'owner@example.com',
          },
          'actor',
        ),
      ).rejects.toThrow('already taken');
    });

    it('cleans up a newly created auth user when organization creation fails', async () => {
      quietFailedCalls();
      const slugCheckChain = makeChain({ data: null, error: null });
      const orgCreateChain = makeChain({ data: null, error: { message: 'insert failed' } });
      let orgCall = 0;

      fromMock.mockImplementation((table: string) => {
        if (table === 'organizations') {
          orgCall += 1;
          return orgCall === 1 ? slugCheckChain : orgCreateChain;
        }
        return makeChain({ data: null, error: null });
      });

      await expect(
        service.createOrganizationWithOwner(
          {
            name: 'Broken Org',
            slug: 'broken-org',
            ownerEmail: 'owner@example.com',
          },
          'actor',
        ),
      ).rejects.toThrow(new OwnWordsError('the write of organizations: no code'));

      expect(deleteAuthAdminUserMock).toHaveBeenCalledWith('user-new');
      expect(authAdminMock.deleteUser).not.toHaveBeenCalled();
    });

    /**
     * Ruling 1160 (a): a failed create is never the 400 "Failed to create organization". A write's
     * own failure answers through databaseFailed, any other failure in our words; each cleans up.
     */
    describe('a failed create', () => {
      const ORG = { id: 'org-9', name: 'Les Lames', slug: 'les-lames', status: 'active' };
      const DTO = { name: 'Les Lames', slug: 'les-lames', ownerEmail: 'lea@example.com' };
      const failure = (call: Promise<unknown>) =>
        call.then(
          () => null,
          (e: unknown) => e,
        );
      // The slug check finds nothing; then the insert, the membership and the audit answer these.
      function tables(orgInsert: ChainResult, member: ChainResult, audit: () => Promise<unknown>) {
        const cleanup = makeChain({ data: null, error: null });
        const chains = [makeChain({ data: null, error: null }), makeChain(orgInsert), cleanup];
        fromMock.mockImplementation((table: string) => {
          if (table === 'organizations') return chains.shift();
          if (table === 'organization_members')
            return { insert: vi.fn().mockResolvedValue(member) };
          if (table === 'audit_log') return { insert: vi.fn().mockImplementation(audit) };
          return makeChain({ data: null, error: null });
        });
        return cleanup;
      }
      const OK = { data: null, error: null };

      beforeEach(() => quietFailedCalls());

      // The slug is the table's only unique column: a 23505 is the slug taken since the check.
      it('a slug taken since the check is the 409 "already taken", and the new account is removed', async () => {
        tables({ data: null, error: { message: 'dup', code: '23505' } }, OK, async () => OK);
        const refusal = await failure(service.createOrganizationWithOwner(DTO, 'actor'));
        expect(refusal).toBeInstanceOf(ConflictException);
        expect((refusal as Error).message).toBe('The slug "les-lames" is already taken');
        expect(deleteAuthAdminUserMock).toHaveBeenCalledWith('user-new');
      });

      it('a failed membership is a 500 in our words, and the organisation is removed', async () => {
        const cleanup = tables(
          { data: ORG, error: null },
          { data: null, error: {} },
          async () => OK,
        );
        const fault = await failure(service.createOrganizationWithOwner(DTO, 'actor'));
        expect(fault).toBeInstanceOf(OwnWordsError);
        expect((fault as Error).message).toBe('the write of organization_members: no code');
        expect(cleanup.delete).toHaveBeenCalled();
        expect(cleanup.eq).toHaveBeenCalledWith('id', 'org-9');
        expect(deleteAuthAdminUserMock).toHaveBeenCalledWith('user-new');
      });

      // supabase-js never rejects: the rejecting audit insert is not a real shape, it stands for a
      // throw that is not the database's (a bug), the only kind that can reach this branch.
      it('any other failure is a 500 in our words, logged by its kind only', async () => {
        const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
        const cleanup = tables({ data: ORG, error: null }, OK, () =>
          Promise.reject(new Error('fetch to lea@example.com failed')),
        );
        const fault = await failure(service.createOrganizationWithOwner(DTO, 'actor'));
        expect(fault).toBeInstanceOf(OwnWordsError);
        expect((fault as Error).message).toBe('the creation of an organization failed');
        expect(logged.mock.calls.map(([line]) => line)).toEqual([
          'organization les-lames not created: Error',
        ]);
        expect(cleanup.eq).toHaveBeenCalledWith('id', 'org-9');
        logged.mockRestore();
      });
    });

    // Ruling 1161 fix round 1: GoTrue down is our fault, a 500 in our words, never a 400.
    it('returns a safe error when internal GoTrue user inspection fails', async () => {
      const errorSpy = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      listAuthAdminUsersMock.mockResolvedValue({
        ok: false,
        status: 500,
        data: null,
        detail: { message: 'gotrue unavailable' },
      });
      fromMock.mockReturnValue(makeChain({ data: null, error: null }));

      await expect(
        service.createOrganizationWithOwner(
          {
            name: 'Inspect Fail',
            slug: 'inspect-fail',
            ownerEmail: 'owner@example.com',
          },
          'actor',
        ),
      ).rejects.toThrow(new OwnWordsError('the list of accounts failed'));

      expect(createAuthAdminUserMock).not.toHaveBeenCalled();
      expect(authAdminMock.listUsers).not.toHaveBeenCalled();
      errorSpy.mockRestore();
    });

    // GoTrue's body can quote an address; the log keeps its status and code only.
    it('logs a failed GoTrue call by its status and code, never its body', async () => {
      const errorSpy = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      listAuthAdminUsersMock.mockResolvedValue({
        ok: false,
        status: 422,
        data: null,
        detail: { code: 422, error_code: 'validation_failed', msg: 'bad owner@example.com' },
      });
      fromMock.mockReturnValue(makeChain({ data: null, error: null }));

      await expect(
        service.createOrganizationWithOwner(
          { name: 'Inspect Fail', slug: 'inspect-fail', ownerEmail: 'owner@example.com' },
          'actor',
        ),
      ).rejects.toThrow(new OwnWordsError('the list of accounts failed'));

      const line = errorSpy.mock.calls.flat().join(' ');
      expect(line).toContain('validation_failed (422)');
      expect(line).not.toContain('owner@example.com');
      errorSpy.mockRestore();
    });

    it('keeps creation successful when magic-link delivery fails', async () => {
      authAdminMock.generateLink.mockResolvedValue({
        data: { properties: {} },
        error: { message: 'email disabled' },
      });
      const orgChain = makeChain({
        data: { id: 'org-3', name: 'No Mail', slug: 'no-mail', status: 'active' },
        error: null,
      });
      const slugCheckChain = makeChain({ data: null, error: null });
      let orgCall = 0;

      fromMock.mockImplementation((table: string) => {
        if (table === 'organizations') {
          orgCall += 1;
          return orgCall === 1 ? slugCheckChain : orgChain;
        }
        if (table === 'organization_members') {
          return { insert: vi.fn().mockResolvedValue({ data: null, error: null }) };
        }
        if (table === 'audit_log') {
          return { insert: vi.fn().mockResolvedValue({ data: null, error: null }) };
        }
        return makeChain({ data: null, error: null });
      });

      const result = await service.createOrganizationWithOwner(
        {
          name: 'No Mail',
          slug: 'no-mail',
          ownerEmail: 'owner@example.com',
        },
        'actor',
      );

      expect(result.magicLinkSent).toBe(false);
      expect(result.owner).not.toBeNull();
      expect(result.owner!.temporaryPassword).toEqual(expect.any(String));
    });

    it('creates an org without an owner when no owner inputs are provided', async () => {
      const orgChain = makeChain({
        data: { id: 'org-no-owner', name: 'No Owner Org', slug: 'no-owner-org', status: 'active' },
        error: null,
      });
      const slugCheckChain = makeChain({ data: null, error: null });
      const memberChain = { insert: vi.fn().mockResolvedValue({ data: null, error: null }) };
      const auditChain = { insert: vi.fn().mockResolvedValue({ data: null, error: null }) };
      let orgCall = 0;

      fromMock.mockImplementation((table: string) => {
        if (table === 'organizations') {
          orgCall += 1;
          return orgCall === 1 ? slugCheckChain : orgChain;
        }
        if (table === 'organization_members') return memberChain;
        if (table === 'audit_log') return auditChain;
        return makeChain({ data: null, error: null });
      });

      const result = await service.createOrganizationWithOwner(
        { name: 'No Owner Org', slug: 'no-owner-org' },
        'actor-super-admin',
      );

      // No auth-user bootstrap should have run.
      expect(createAuthAdminUserMock).not.toHaveBeenCalled();
      expect(listAuthAdminUsersMock).not.toHaveBeenCalled();

      // Org row should be inserted with the super-admin as created_by.
      expect(orgChain.insert).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'No Owner Org',
          slug: 'no-owner-org',
          created_by_user_id: 'actor-super-admin',
        }),
      );

      // No member row should be inserted.
      expect(memberChain.insert).not.toHaveBeenCalled();

      // Audit log should reflect the ownerless creation.
      expect(auditChain.insert).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'org.create_without_owner',
          payload_json: expect.objectContaining({ owner_user_id: null, owner_created: false }),
        }),
      );

      // Response shape: no owner / no membership / no magic link.
      expect(result.owner).toBeNull();
      expect(result.membership).toBeNull();
      expect(result.magicLinkSent).toBe(false);
      expect(mockMail.sendMagicLink).not.toHaveBeenCalled();
    });
  });

  describe('reassignOwner — assign-later flows', () => {
    function setupOrgFixture(opts: { currentOwnerUserId?: string }) {
      const orgExistsChain = makeChain({ data: { id: 'org-1' }, error: null });

      const hasCurrentOwner = !!opts.currentOwnerUserId;
      const currentOwnersChain = makeAwaitableChain({
        data: hasCurrentOwner ? [{ user_id: opts.currentOwnerUserId }] : [],
        error: null,
      });

      const demoteChain = makeChain({ data: null, error: null });

      const existingMemberChain = makeChain({ data: null, error: null });
      existingMemberChain.maybeSingle.mockResolvedValue({ data: null, error: null });

      const insertMemberChain = { insert: vi.fn().mockResolvedValue({ data: null, error: null }) };

      const auditChain = { insert: vi.fn().mockResolvedValue({ data: null, error: null }) };

      const orgRowChain = makeChain({
        data: { name: 'Test Org', slug: 'test-org' },
        error: null,
      });

      let orgCall = 0;
      let memberCall = 0;
      fromMock.mockImplementation((table: string) => {
        if (table === 'organizations') {
          orgCall += 1;
          return orgCall === 1 ? orgExistsChain : orgRowChain;
        }
        if (table === 'organization_members') {
          memberCall += 1;
          // Sequence (the new owner first, then the old one steps down, ruling 1169):
          //   1: SELECT current owners
          //   2: SELECT existing member row for new owner
          //   3: INSERT new owner member (when not already a member)
          //   4: UPDATE demote (only when there is a current owner)
          if (memberCall === 1) return currentOwnersChain;
          if (memberCall === 2) return existingMemberChain;
          if (memberCall === 3) return insertMemberChain;
          return demoteChain;
        }
        if (table === 'audit_log') return auditChain;
        return makeChain({ data: null, error: null });
      });

      return { auditChain, insertMemberChain, demoteChain };
    }

    it('assigns a brand-new owner via email on an ownerless org', async () => {
      const { auditChain, insertMemberChain, demoteChain } = setupOrgFixture({
        // no currentOwnerUserId → ownerless
      });

      const result = await service.reassignOwner(
        'org-1',
        { ownerEmail: 'new-owner@example.com', ownerDisplayName: 'New Owner' },
        'actor-super-admin',
      );

      // bootstrap creates the user
      expect(createAuthAdminUserMock).toHaveBeenCalledWith(
        expect.objectContaining({ email: 'new-owner@example.com' }),
      );
      // no demotion (no current owner)
      expect(demoteChain.update).not.toHaveBeenCalled();
      // member row inserted as owner
      expect(insertMemberChain.insert).toHaveBeenCalledWith({
        organization_id: 'org-1',
        user_id: 'user-new',
        role: 'owner',
      });
      // audit action distinguishes from reassign
      expect(auditChain.insert).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'org.owner_assigned',
          payload_json: expect.objectContaining({ new_owner_user_id: 'user-new' }),
        }),
      );
      expect(result.action).toBe('org.owner_assigned');
      expect(result.ownerCreated).toBe(true);
    });

    it('reassigns ownership via existing userId on an org that already has an owner', async () => {
      // Existing platform user lookup → user-existing
      getAuthAdminUserMock.mockResolvedValue({
        ok: true,
        status: 200,
        data: { id: 'user-existing', email: 'existing@example.com', user_metadata: {} },
        detail: {},
      });

      const { auditChain, insertMemberChain, demoteChain } = setupOrgFixture({
        currentOwnerUserId: 'old-owner-user-id',
      });

      const result = await service.reassignOwner(
        'org-1',
        { ownerUserId: 'user-existing' },
        'actor-super-admin',
      );

      // Old owner demoted
      expect(demoteChain.update).toHaveBeenCalledWith({ role: 'admin' });
      // New owner inserted as member (since maybeSingle returned null)
      expect(insertMemberChain.insert).toHaveBeenCalledWith({
        organization_id: 'org-1',
        user_id: 'user-existing',
        role: 'owner',
      });
      // No new auth user created
      expect(createAuthAdminUserMock).not.toHaveBeenCalled();
      // Audit reflects reassignment, not first-time assignment
      expect(auditChain.insert).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'org.owner_reassigned',
        }),
      );
      expect(result.action).toBe('org.owner_reassigned');
      expect(result.ownerCreated).toBe(false);
    });
  });

  describe('listOrganizations', () => {
    it('a missing table is a fault in our words, never an empty list', async () => {
      quietFailedCalls();
      fromMock.mockReturnValue(
        makeAwaitableChain({
          data: null,
          error: { message: 'relation "organizations" does not exist', code: '42P01' },
        }),
      );

      await expect(service.listOrganizations({})).rejects.toThrow(
        new OwnWordsError('the read of organizations: undefined_table (42P01)'),
      );
    });

    it('returns mapped org list on success', async () => {
      listAuthAdminUsersMock.mockResolvedValue({
        ok: true,
        status: 200,
        data: {
          users: [
            {
              id: 'u1',
              email: 'owner@example.com',
              user_metadata: { display_name: 'Owner Name' },
            },
          ],
        },
        detail: {},
      });
      const mockOrgs = [
        {
          id: 'org-1',
          name: 'Lyon AMHE',
          slug: 'myclash-hq',
          status: 'active',
          created_at: '2026-01-01T00:00:00Z',
          organization_members: [{ user_id: 'u1', role: 'owner' }],
          events: [{ id: 'e1' }, { id: 'e2' }],
        },
      ];
      fromMock.mockReturnValue(makeAwaitableChain({ data: mockOrgs, error: null }));

      const result = await service.listOrganizations({});
      expect(result).toHaveLength(1);
      expect(result[0]?.name).toBe('Lyon AMHE');
      expect(result[0]?.member_count).toBe(1);
      expect(result[0]?.event_count).toBe(2);
      expect(result[0]?.owner_email).toBe('owner@example.com');
      expect(result[0]?.owner_name).toBe('Owner Name');
      expect(result[0]?.owner_username).toBe('Owner Name');
      expect(result[0]?.is_protected).toBe(true);
    });
  });

  describe('suspendOrganization', () => {
    it('calls update with status=suspended and writes audit log', async () => {
      const updateEq = vi.fn().mockResolvedValue({ data: null, error: null });
      const orgChain = makeChain({ data: { slug: 'normal-org' }, error: null });
      orgChain.update.mockReturnValue({ eq: updateEq });
      const insertChain = {
        insert: vi.fn().mockResolvedValue({ data: null, error: null }),
      };

      fromMock.mockImplementation((table: string) => {
        if (table === 'organizations') return orgChain;
        if (table === 'audit_log') return insertChain;
        return makeChain({ data: null, error: null });
      });

      await service.suspendOrganization('org-1', 'actor-user');
      expect(orgChain.update).toHaveBeenCalledWith({ status: 'suspended' });
      expect(updateEq).toHaveBeenCalledWith('id', 'org-1');
    });

    it('refuses to suspend the protected MyClash HQ organization', async () => {
      const orgChain = makeChain({ data: { slug: 'myclash-hq' }, error: null });
      fromMock.mockImplementation((table: string) => {
        if (table === 'organizations') return orgChain;
        return makeChain({ data: null, error: null });
      });

      await expect(service.suspendOrganization('org-hq', 'actor-user')).rejects.toThrow(
        'The MyClash HQ organization cannot be suspended',
      );

      expect(orgChain.update).not.toHaveBeenCalled();
    });

    /** The status update answers `error`, as PostgREST does. */
    function failedStatusUpdate(error: { code?: string; message: string }) {
      const orgChain = makeChain({ data: { slug: 'normal-org' }, error: null });
      orgChain.update.mockReturnValue({
        eq: vi.fn().mockResolvedValue({ data: null, error }),
      });
      fromMock.mockImplementation((table: string) =>
        table === 'organizations' ? orgChain : makeChain({ data: null, error: null }),
      );
    }

    // Plan call 10: the catch-all passes our answer on; it no longer folds it into a 400.
    it('a failed update with no code is a fault in our words (a 500), not a 400', async () => {
      quietFailedCalls();
      failedStatusUpdate({ message: 'connection reset' });

      const error = await service.suspendOrganization('org-1', 'actor').catch((e: unknown) => e);

      expect(error).toBeInstanceOf(OwnWordsError);
      expect((error as Error).message).toBe('the write of organizations: no code');
    });

    it('a refused update is the 400 database_refused, not "Failed to …"', async () => {
      quietFailedCalls();
      failedStatusUpdate({ code: '23514', message: 'organizations_status_check' });

      const error = await service.suspendOrganization('org-1', 'actor').catch((e: unknown) => e);

      expectDatabaseRefusal(error);
    });
  });

  describe('approveOrganization', () => {
    it('calls update with status=active and writes approve audit log', async () => {
      const updateChain = {
        update: vi.fn().mockReturnThis(),
        eq: vi.fn().mockResolvedValue({ data: null, error: null }),
      };
      const insertChain = {
        insert: vi.fn().mockResolvedValue({ data: null, error: null }),
      };

      fromMock.mockImplementation((table: string) => {
        if (table === 'organizations') return updateChain;
        if (table === 'audit_log') return insertChain;
        return makeChain({ data: null, error: null });
      });

      await service.approveOrganization('org-1', 'actor-user');

      expect(updateChain.update).toHaveBeenCalledWith({ status: 'active' });
      expect(insertChain.insert).toHaveBeenCalledWith(
        expect.objectContaining({
          actor_user_id: 'actor-user',
          action: 'org.approve',
          entity_type: 'organization',
          entity_id: 'org-1',
          payload_json: { status: 'active' },
        }),
      );
    });
  });

  /**
   * Ruling 1158 (A, B): an organisation's failed read is a fault or a refusal in our words, never
   * an empty list, "not found" or "Could not validate". A missing organisation keeps its 404.
   */
  describe('a failed read of the organisations', () => {
    const FAULT = { data: null, error: { message: 'fetch failed' } };
    const REFUSED = { data: null, error: { message: 'x', code: '22P02' } };
    const failure = (call: Promise<unknown>) =>
      call.then(
        () => null,
        (e: unknown) => e,
      );

    beforeEach(() => quietFailedCalls());

    it('the list: a fault is a 500 in our words, a refusal the 400 database_refused', async () => {
      fromMock.mockReturnValue(makeAwaitableChain(FAULT));
      const fault = await failure(service.listOrganizations({}));
      expect(fault).toBeInstanceOf(OwnWordsError);
      expect((fault as Error).message).toBe('the read of organizations: no code');
      fromMock.mockReturnValue(makeAwaitableChain(REFUSED));
      expectDatabaseRefusal(await failure(service.listOrganizations({})));
    });

    it('the detail: a fault is a 500, a refusal a 400, and only a missing row the 404', async () => {
      fromMock.mockReturnValue(makeChain(FAULT));
      const fault = await failure(service.getOrganization('org-1'));
      expect(fault).toBeInstanceOf(OwnWordsError);
      expect((fault as Error).message).toBe('the read of organizations: no code');
      fromMock.mockReturnValue(makeChain(REFUSED));
      expectDatabaseRefusal(await failure(service.getOrganization('org-1')));
      fromMock.mockReturnValue(makeChain({ data: null, error: null }));
      expect(await failure(service.getOrganization('org-1'))).toBeInstanceOf(NotFoundException);
    });

    it('the checks before a delete, a suspension and a new slug answer in our words', async () => {
      fromMock.mockReturnValue(makeChain(FAULT));
      const checks = [
        service.deleteOrganization('org-1', 'actor'),
        service.suspendOrganization('org-1', 'actor'),
        service.createOrganizationWithOwner(
          { name: 'Les Lames', slug: 'les-lames' } as never,
          'actor',
        ),
      ];
      for (const check of checks) {
        const fault = await failure(check);
        expect(fault).toBeInstanceOf(OwnWordsError);
        expect((fault as Error).message).toBe('the read of organizations: no code');
      }
      fromMock.mockReturnValue(makeChain(REFUSED));
      expectDatabaseRefusal(await failure(service.suspendOrganization('org-1', 'actor')));
    });

    // A failure that is not the database's (here the account lookup throws) is a 500 too: never
    // an empty list or "not found", and the log names its kind, never its text.
    it('any other failure of the list or the detail is a 500 in our words', async () => {
      const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      listAuthAdminUsersMock.mockRejectedValue(new Error('gotrue said lea@example.com'));
      const org = {
        id: 'org-1',
        name: 'Les Lames',
        slug: 'les-lames',
        status: 'active',
        created_at: '2026-01-01T00:00:00Z',
        organization_members: [{ user_id: 'u1', role: 'owner', created_at: '2026-01-02' }],
        events: [],
      };
      fromMock.mockReturnValue(makeAwaitableChain({ data: [org], error: null }));
      const list = await failure(service.listOrganizations({}));
      expect(list).toBeInstanceOf(OwnWordsError);
      expect((list as Error).message).toBe('the list of organizations failed');
      fromMock.mockReturnValue(makeChain({ data: org, error: null }));
      const detail = await failure(service.getOrganization('org-1'));
      expect(detail).toBeInstanceOf(OwnWordsError);
      expect((detail as Error).message).toBe('the detail of an organization failed');
      expect(logged.mock.calls.map(([line]) => line)).toEqual([
        'organizations not listed: Error',
        'organization org-1 not read: Error',
      ]);
      logged.mockRestore();
    });
  });

  describe('getOrganization', () => {
    it('throws NotFoundException when org not found', async () => {
      const chain = makeChain({ data: null, error: null });
      chain.maybeSingle.mockResolvedValue({ data: null, error: null });
      fromMock.mockReturnValue(chain);

      await expect(service.getOrganization('nonexistent-id')).rejects.toThrow(NotFoundException);
    });

    it('returns enriched organization members with display names and emails', async () => {
      listAuthAdminUsersMock.mockResolvedValue({
        ok: true,
        status: 200,
        data: {
          users: [
            {
              id: 'u1',
              email: 'owner@example.com',
              user_metadata: { display_name: 'Owner Name' },
            },
          ],
        },
        detail: {},
      });
      const orgChain = makeChain({
        data: {
          id: 'org-1',
          name: 'MyClash HQ',
          slug: 'myclash-hq',
          status: 'active',
          created_at: '2026-01-01T00:00:00Z',
          organization_members: [{ user_id: 'u1', role: 'owner', created_at: '2026-01-02' }],
          events: [],
        },
        error: null,
      });

      fromMock.mockImplementation((table: string) => {
        if (table === 'organizations') return orgChain;
        if (table === 'audit_log') return makeChain({ data: [], error: null });
        return makeChain({ data: null, error: null });
      });

      const result = await service.getOrganization('org-1');

      expect(result.is_protected).toBe(true);
      expect(result.owner_email).toBe('owner@example.com');
      expect(result.owner_name).toBe('Owner Name');
      expect(result.members[0]).toEqual({
        user_id: 'u1',
        email: 'owner@example.com',
        display_name: 'Owner Name',
        username: 'Owner Name',
        role: 'owner',
        joined_at: '2026-01-02',
      });
    });
  });

  describe('deleteOrganization', () => {
    it('refuses to hard-delete the protected MyClash HQ organization', async () => {
      const protectedOrgChain = makeChain({ data: { slug: 'myclash-hq' }, error: null });
      fromMock.mockImplementation((table: string) => {
        if (table === 'organizations') return protectedOrgChain;
        return makeChain({ data: null, error: null });
      });

      await expect(service.deleteOrganization('org-hq', 'actor')).rejects.toThrow(
        'The MyClash HQ organization cannot be deleted',
      );

      expect(protectedOrgChain.delete).not.toHaveBeenCalled();
    });

    /** The club's Events go with it, and their League points with them (ruling 233). */
    function orgDeleteSteps() {
      const steps: string[] = [];
      const orgChain = makeChain({ data: { slug: 'les-lames' }, error: null });
      orgChain.delete.mockImplementation(() => {
        steps.push('delete');
        return orgChain;
      });
      // One Event, one Workshop, one instructor line holding one photo (3.6).
      const reads: Record<string, unknown> = {
        events: [{ id: 'e-1' }],
        workshops: [{ id: 'w-1' }],
        workshop_instructors: [{ id: 'wi-1' }],
      };
      const read = (table: string) => ({
        select: () => ({
          eq: async (column: string, value: string) => {
            steps.push(`read ${table} ${column} ${value}`);
            return { data: reads[table], error: null };
          },
        }),
      });
      fromMock.mockImplementation((table: string) =>
        table === 'organizations'
          ? orgChain
          : table in reads
            ? read(table)
            : makeChain({ data: null, error: null }),
      );
      const bucket = {
        list: vi.fn(async () => ({ data: [{ name: 'photo-1.jpg' }], error: null })),
        remove: vi.fn(async (keys: string[]) => {
          steps.push(`remove ${keys.join(',')}`);
          return { data: [], error: null };
        }),
      };
      Object.assign(mockSupabase.service, { storage: { from: () => bucket } });
      mockLeagues.leaguesHoldingResultsOf.mockImplementation(async (target: string, id: string) => {
        steps.push(`read ${target} ${id}`);
        return ['league-a'];
      });
      mockLeagues.rerankAfterDelete.mockImplementation(async (ids: string[], deleted: string) => {
        steps.push(`rerank ${ids.join(',')} after ${deleted}`);
      });
      return { steps, orgChain };
    }

    it('reads the Leagues of the club before the delete, and ranks them again after it', async () => {
      const { steps, orgChain } = orgDeleteSteps();
      await service.deleteOrganization('org-1', 'actor');
      // Ruling 1168: the one organisations read is the check; no "<deleted>" placeholder is made.
      expect(orgChain.select.mock.calls).toEqual([['slug']]);
      expect(steps).toEqual([
        'read organization org-1',
        // Its Workshops' instructor photos go before the cascade takes their lines (3.6).
        'read events organization_id org-1',
        'read workshops event_id e-1',
        'read workshop_instructors workshop_id w-1',
        'remove workshop_instructors/wi-1/photo-1.jpg',
        'delete',
        'rerank league-a after organization org-1',
      ]);
    });

    // A failure that is not the database's is a 500 in our words, logged by its kind only.
    it('deletes nothing when the League read fails', async () => {
      const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      const { steps, orgChain } = orgDeleteSteps();
      mockLeagues.leaguesHoldingResultsOf.mockRejectedValueOnce(new Error('read failed'));
      await expect(service.deleteOrganization('org-1', 'actor')).rejects.toThrow(
        new OwnWordsError('the delete of an organization failed'),
      );
      expect(orgChain.delete).not.toHaveBeenCalled();
      expect(steps).toEqual([]);
      expect(logged.mock.calls.map(([line]) => line)).toEqual([
        'organization org-1 not deleted: Error',
      ]);
      logged.mockRestore();
    });

    /** The delete answers `error`, as PostgREST does; the steps before it run as usual. */
    function failedDelete(error: { code?: string; message: string }) {
      const { steps, orgChain } = orgDeleteSteps();
      orgChain.delete.mockImplementation(() => {
        steps.push('delete');
        return { eq: vi.fn().mockResolvedValue({ data: null, error }) } as never;
      });
      return { steps };
    }

    // Plan call 10: the catch-all passes our answer on; it no longer folds it into a 400.
    it('a failed delete with no code is a fault in our words (a 500), and ranks nothing again', async () => {
      quietFailedCalls();
      const { steps } = failedDelete({ message: 'connection reset' });

      const error = await service.deleteOrganization('org-1', 'actor').catch((e: unknown) => e);

      expect(error).toBeInstanceOf(OwnWordsError);
      expect((error as Error).message).toBe('the write of organizations: no code');
      expect(steps.at(-1)).toBe('delete');
    });

    it('a refused delete is the 400 database_refused, not "Failed to delete organization"', async () => {
      quietFailedCalls();
      failedDelete({ code: '23503', message: 'events_organization_id_fkey' });

      const error = await service.deleteOrganization('org-1', 'actor').catch((e: unknown) => e);

      expectDatabaseRefusal(error);
    });
  });

  describe('reassignOwner', () => {
    it('throws BadRequestException when no owner identifier is provided', async () => {
      await expect(service.reassignOwner('org-1', {}, 'actor')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('throws BadRequestException when both ownerUserId and ownerEmail are provided', async () => {
      await expect(
        service.reassignOwner(
          'org-1',
          { ownerUserId: 'user-1', ownerEmail: 'x@example.com' },
          'actor',
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
