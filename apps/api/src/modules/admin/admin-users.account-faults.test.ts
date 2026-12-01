/**
 * The accounts console over a GoTrue or a database that does not answer. A verdict ("not found",
 * "could not create") is GoTrue judging the account; a server that is down, throttled or refuses our
 * own service key judges nothing, and is a fault: a 500 in our words, reported.
 */
import { BadRequestException, Logger, NotFoundException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { mockSupabase, supabaseChain, type TableSeed } from '../../common/testing/supabase-chain';
import {
  AdminUsersService,
  DELETION_REFERENCE_CHECKS as REFERENCE_CHECKS,
} from './admin-users.service';

const CLEANUP_DELETIONS = REFERENCE_CHECKS.filter((check) => check.cleanup);
const BLIP = { data: null, error: { message: 'connection to db.internal lost', code: '08006' } };
const EMPTY = { data: [], error: null };
const answer = (status: number) => ({
  ok: status < 400 && status > 0,
  status,
  detail: { msg: 'Email address "someone@example.org" is invalid' },
  data: status < 400 && status > 0 ? { id: 'user-1', email: 'someone@example.org' } : null,
});

/** Every table the delete's checks and clean-up read, empty, but the ones `seeds` names. */
function tables(seeds: Record<string, TableSeed>) {
  const names = [
    ...REFERENCE_CHECKS.map((check) => check.table),
    ...CLEANUP_DELETIONS.map((deletion) => deletion.table),
    ...['persons', 'global_persons', 'organization_members', 'platform_roles', 'audit_log'],
  ];
  return { ...Object.fromEntries(names.map((name) => [name, EMPTY])), ...seeds };
}

function usersOver(
  accounts: Record<string, unknown>,
  seeds: Record<string, TableSeed> = {},
  generateLink: unknown = undefined,
  fails?: (table: string, verb: string, columns: unknown) => boolean,
) {
  const supabase = mockSupabase(tables(seeds));
  const service = { ...supabase.service, auth: { admin: { generateLink } } };
  const from = supabase.from.getMockImplementation()!;
  supabase.from.mockImplementation((table) => {
    const chain = from(table);
    for (const verb of ['select', 'update', 'delete'] as const) {
      const ask = chain[verb].getMockImplementation() as (...args: unknown[]) => unknown;
      chain[verb].mockImplementation((...args: unknown[]) =>
        fails && fails(table, verb, args[0]) ? supabaseChain(BLIP) : ask(...args),
      );
    }
    return chain;
  });
  return new AdminUsersService(
    { service, ...accounts } as never,
    { sendMagicLink: vi.fn() } as never,
    { get: () => undefined } as never,
  );
}
const failureOf = (call: Promise<unknown>) =>
  call.then(
    (value) => value,
    (failure: unknown) => failure,
  );

type Door = [
  name: string,
  method: string,
  judged: number[],
  press: (service: AdminUsersService) => Promise<unknown>,
  refusal: unknown,
];
const NEW = { email: 'someone@example.org' } as never;
const DOORS: Door[] = [
  ['the read of one', 'getAuthAdminUser', [404], (s) => s.getUser('user-1'), NotFoundException],
  [
    'a platform role',
    'getAuthAdminUser',
    [404],
    (s) => s.setPlatformRole('user-1', 'super_admin', 'actor'),
    BadRequestException,
  ],
  [
    'a reset link',
    'getAuthAdminUser',
    [404],
    (s) => s.sendPasswordReset('user-1', 'actor'),
    BadRequestException,
  ],
  [
    'a creation',
    'createAuthAdminUser',
    [400, 422],
    (s) => s.createPlatformUser(NEW, 'actor'),
    BadRequestException,
  ],
  [
    'an edit',
    'updateAuthAdminUser',
    [400, 404, 422],
    (s) => s.updateUser('user-1', { displayName: 'Someone' } as never, 'actor'),
    BadRequestException,
  ],
  [
    'a new temporary password',
    'updateAuthAdminUser',
    [400, 404, 422],
    (s) => s.regenerateTempPassword('user-1', 'actor'),
    BadRequestException,
  ],
  [
    'a ban',
    'updateAuthAdminUser',
    [400, 404, 422],
    (s) => s.disableUser('user-1', 'actor'),
    BadRequestException,
  ],
  [
    'a deletion',
    'deleteAuthAdminUser',
    [404],
    (s) => s.deletePlatformUser('user-1', 'actor', 'safe'),
    BadRequestException,
  ],
];

describe('an account the account server does not answer for', () => {
  beforeEach(() => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  it.each(DOORS)(
    '%s: our key refused, a throttle, a fault: a 500',
    async (_n, method, _j, press) => {
      for (const status of [0, 401, 403, 408, 429, 500, 503]) {
        const failure = await failureOf(
          press(usersOver({ [method]: vi.fn().mockResolvedValue(answer(status)) })),
        );
        expect(failure, String(status)).toBeInstanceOf(OwnWordsError);
        expect((failure as Error).message).not.toContain('@');
      }
    },
  );

  it.each(DOORS)('%s: judged, it keeps its refusal', async (_n, method, judged, press, refusal) => {
    for (const status of judged) {
      const failure = await failureOf(
        press(usersOver({ [method]: vi.fn().mockResolvedValue(answer(status)) })),
      );
      expect(failure, String(status)).toBeInstanceOf(refusal);
    }
  });

  it('is no orphan row of the platform list, but the list itself that fails', async () => {
    const seeds = {
      platform_roles: { data: [{ user_id: 'user-1', role: 'super_admin' }], error: null },
    };
    const list = (status: number) =>
      usersOver({ getAuthAdminUser: vi.fn().mockResolvedValue(answer(status)) }, seeds).listUsers({
        scope: 'platform',
      });

    expect(await failureOf(list(503))).toBeInstanceOf(OwnWordsError);
    await expect(list(404)).resolves.toMatchObject({ users: [] });
  });

  it('is not listed as "could not inspect": a list that fails is a 500', async () => {
    const listAuthAdminUsers = vi.fn().mockResolvedValue(answer(422));
    const failure = await failureOf(usersOver({ listAuthAdminUsers }).listUsers({ scope: 'user' }));
    expect(failure).toBeInstanceOf(OwnWordsError);
    expect((failure as Error).message).toBe('the list of accounts failed');
  });

  it.each([
    [503, OwnWordsError],
    [422, BadRequestException],
  ])('a reset link GoTrue answers %s for', async (status, kind) => {
    const generateLink = vi.fn().mockResolvedValue({ data: null, error: { status } });
    const getAuthAdminUser = vi.fn().mockResolvedValue(answer(200));
    const failure = await failureOf(
      usersOver({ getAuthAdminUser }, {}, generateLink).sendPasswordReset('user-1', 'actor'),
    );
    expect(failure).toBeInstanceOf(kind);
  });
});

describe('a deletion whose references cannot be read, or cleaned up', () => {
  beforeEach(quietFailedCalls);
  afterEach(() => vi.restoreAllMocks());

  // One read each: the rows she claimed, a reference, what she owns, and who else owns it (the
  // second read of that column; the first is the reference check's).
  it.each([
    ['persons', 'id', 1],
    ['follows', 'follower_user_id', 1],
    ['organization_members', 'organization_id', 1],
    ['organization_members', 'user_id', 2],
  ])(
    'the read of %s (%s, no. %i) is a fault, and nothing is deleted',
    async (table, column, nth) => {
      const deleteAuthAdminUser = vi.fn().mockResolvedValue(answer(200));
      const owned = { data: [{ organization_id: 'org-1', user_id: 'other' }], error: null };
      let asked = 0;
      const failing = (from: string, verb: string, columns: unknown) =>
        from === table && verb === 'select' && columns === column && ++asked === nth;
      const users = usersOver(
        { deleteAuthAdminUser },
        { organization_members: owned },
        undefined,
        failing,
      );

      const failure = await failureOf(users.deletePlatformUser('u', 'actor', 'safe'));

      expect(failure).toBeInstanceOf(OwnWordsError);
      expect((failure as Error).message).toBe(`the read of ${table}: connection_failure (08006)`);
      expect(asked).toBe(nth);
      expect(deleteAuthAdminUser).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['persons', 'update'],
    ['global_persons', 'update'],
    [CLEANUP_DELETIONS[0]!.table, 'delete'],
  ])('a clean-up of %s that fails is a fault, and no account is deleted', async (table, verb) => {
    const deleteAuthAdminUser = vi.fn().mockResolvedValue(answer(200));
    const failing = (asked: string, how: string) => asked === table && how === verb;
    const failure = await failureOf(
      usersOver({ deleteAuthAdminUser }, {}, undefined, failing).deletePlatformUser(
        'u',
        'actor',
        'cleanup',
      ),
    );
    expect(failure).toBeInstanceOf(OwnWordsError);
    expect((failure as Error).message).toBe(`the write of ${table}: connection_failure (08006)`);
    expect(deleteAuthAdminUser).not.toHaveBeenCalled();
  });
});
