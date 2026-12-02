/**
 * A temporary password that is shown, or kept, by mistake is a credential leak. Each step of its
 * Reveal and its Lock that cannot be read or written is a fault: nothing revealed, nothing called
 * locked, nothing audited.
 */
import { Logger, NotFoundException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { captureApiException } from '../../common/observability/sentry';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  mockSupabase,
  selectsFor,
  writesTo,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { AdminUsersService } from './admin-users.service';

vi.mock('../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));

const BLIP = { data: null, error: { message: 'connection to db.internal lost', code: '08006' } };
const STORED = {
  user_id: 'user-new',
  password: 'stored-temp',
  supabase_updated_at: '2026-05-26T12:00:00Z',
};
const VAULT = 'admin_user_temp_passwords';

const account = (updated_at?: string) => ({
  ok: true,
  status: 200,
  detail: {},
  data: { id: 'user-new', ...(updated_at ? { updated_at } : {}) },
});
const noAnswer = (status: number) => ({ ok: false, status, detail: {}, data: null });

function vault(seed: TableSeed, answer: unknown = account(STORED.supabase_updated_at)) {
  const supabase = mockSupabase({ [VAULT]: seed, audit_log: { data: null, error: null } });
  const service = new AdminUsersService(
    {
      ...supabase,
      getAuthAdminUser: vi.fn().mockResolvedValue(answer),
      createAuthAdminUser: vi.fn().mockResolvedValue(answer),
    } as never,
    {} as never,
    { get: () => undefined } as never,
    {} as never,
  );
  const audited = () =>
    writesTo(supabase, 'audit_log').map((write) => (write.row as { action: string }).action);
  return { service, supabase, audited };
}

/** The rejection of `call`, which must be one: a resolved answer is returned as it is. */
const failureOf = (call: Promise<unknown>) =>
  call.then(
    (answer) => answer,
    (failure: unknown) => failure,
  );

describe('the temporary password of a new account', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    quietFailedCalls();
  });
  afterEach(() => vi.restoreAllMocks());

  it('is not "locked" when its delete fails, and no audit row says it was', async () => {
    const { service, audited } = vault(BLIP);

    const failure = await failureOf(service.lockTempPassword('user-new', 'actor'));

    expect(failure).toBeInstanceOf(OwnWordsError);
    expect((failure as Error).message).toBe(`the write of ${VAULT}: connection_failure (08006)`);
    expect(audited()).toEqual([]);
  });

  it('is locked when its delete lands, and audited after it', async () => {
    const { service, supabase, audited } = vault({ rows: [STORED] });

    await expect(service.lockTempPassword('user-new', 'actor')).resolves.toEqual({
      status: 'locked',
    });

    expect(writesTo(supabase, VAULT).map((write) => write.op)).toEqual(['delete']);
    expect(audited()).toEqual(['user.temp_password.lock']);
  });

  it('is not "expired" when it cannot be read', async () => {
    const { service, audited } = vault(BLIP);

    const failure = await failureOf(service.revealTempPassword('user-new', 'actor'));

    expect(failure).toBeInstanceOf(OwnWordsError);
    expect((failure as Error).message).toBe(`the read of ${VAULT}: connection_failure (08006)`);
    expect(audited()).toEqual([]);
  });

  // The check "has she set her own?" must never be skipped: the password could be a live one.
  it.each([
    ['no answer', noAnswer(0)],
    ['a server fault', noAnswer(502)],
    ['a throttle', noAnswer(429)],
    ['a refusal of our own key', noAnswer(401)],
    ['an account with no change time', account()],
  ])('is not revealed on %s of the account server', async (_case, answer) => {
    const errors = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { service, supabase, audited } = vault({ rows: [STORED] }, answer);

    const failure = await failureOf(service.revealTempPassword('user-new', 'actor'));

    expect(failure).toBeInstanceOf(OwnWordsError);
    expect((failure as Error).message).toMatch(/^the read of an account/);
    expect(writesTo(supabase, VAULT)).toEqual([]);
    expect(audited()).toEqual([]);
    errors.mockRestore();
  });

  it('is not revealed of an account that is gone', async () => {
    const { service, audited } = vault({ rows: [STORED] }, noAnswer(404));

    const failure = await failureOf(service.revealTempPassword('user-new', 'actor'));

    expect(failure).toBeInstanceOf(NotFoundException);
    expect(audited()).toEqual([]);
  });

  it('is revealed while the account has not changed', async () => {
    const { service, supabase, audited } = vault({ rows: [STORED] });

    await expect(service.revealTempPassword('user-new', 'actor')).resolves.toEqual({
      status: 'active',
      password: 'stored-temp',
    });

    expect(selectsFor(supabase.from, VAULT)).toEqual(['password, supabase_updated_at']);
    expect(audited()).toEqual(['user.temp_password.reveal']);
  });

  it('is a fault, not "changed", when the stored one cannot be wiped after a change', async () => {
    const stored = { data: STORED, error: null };
    const { service } = vault([stored, BLIP], account('2026-05-27T00:00:00Z'));

    const failure = await failureOf(service.revealTempPassword('user-new', 'actor'));

    expect((failure as Error).message).toBe(`the write of ${VAULT}: connection_failure (08006)`);
  });

  it('is still handed over when it could not be stored for a later Reveal, and reported', async () => {
    const { service } = vault(BLIP, account('2026-05-26T12:00:00Z'));

    const created = await service.createPlatformUser(
      { email: 'new@example.org' } as never,
      'actor',
    );

    expect(created.temporaryPassword.length).toBeGreaterThan(0);
    expect(captureApiException).toHaveBeenCalledOnce();
    const [reported] = vi.mocked(captureApiException).mock.calls[0]!;
    expect((reported as Error).message).toBe(`the write of ${VAULT}: connection_failure (08006)`);
  });
});
