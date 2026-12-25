import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as jwt from 'jsonwebtoken';
import type { LegalAcceptanceService } from '../privacy/legal-acceptance.service';
import { AuthService } from './auth.service';
import { mockSupabase as seededSupabase } from '../../common/testing/supabase-chain';

/**
 * `/me` renews a login that is about to end, not only one that has ended
 * (operator ruling 94).
 *
 * A hall screen signed in as a club member reads a hidden bout every two
 * seconds. The access token inside its cookie lives one hour; the moment it
 * expires, the API reads the screen as a stranger and the bout answers "not
 * found". Display pages call `/me` every minute, and `/me` renews the login
 * once it has under five minutes left, so the token is replaced before it ends.
 */
const USER = { id: 'user-1', email: 'member@example.com', user_metadata: {} };

const supabase = {
  getAuthUser: vi.fn(),
  refreshSession: vi.fn(),
  // An account with no profile, no role, no club and no League grant.
  service: seededSupabase({
    global_persons: { rows: [] },
    platform_roles: { rows: [] },
    organization_members: { rows: [] },
    league_user_roles: { rows: [] },
  }),
};

const config = {
  getOrThrow: vi.fn(),
  get: vi.fn((key: string, def?: string) => (key === 'DOMAIN' ? 'myclash.localhost' : (def ?? ''))),
};

/** An access token that ends `seconds` from now (the signature is never checked here). */
const tokenEndingIn = (seconds: number) =>
  jwt.sign({ sub: USER.id, exp: Math.floor(Date.now() / 1000) + seconds }, 'test-secret');

function makeReply() {
  return { setCookie: vi.fn(), clearCookie: vi.fn(), send: vi.fn(), redirect: vi.fn() };
}

const signedIn = (accessToken: string) =>
  ({
    headers: { authorization: `Bearer ${accessToken}` },
    cookies: { 'sb-refresh-token': 'old-refresh' },
  }) as never;

describe('AuthService.getMe — a login about to end is renewed early', () => {
  let service: AuthService;

  beforeEach(() => {
    vi.clearAllMocks();
    // GoTrue accepts both the current and the renewed token.
    supabase.getAuthUser.mockResolvedValue(USER);
    supabase.refreshSession.mockResolvedValue({
      access_token: 'fresh-access',
      refresh_token: 'fresh-refresh',
      expires_in: 3600,
    });
    service = new AuthService(
      supabase as never,
      { sendMagicLink: vi.fn() } as never,
      config as never,
      {} as never,
      { pendingFor: vi.fn().mockResolvedValue([]) } as unknown as LegalAcceptanceService,
      {} as never,
    );
  });

  it('renews a login with under five minutes left, and the caller stays signed in', async () => {
    const reply = makeReply();
    const me = await service.getMe(signedIn(tokenEndingIn(120)), reply as never);

    expect(supabase.refreshSession).toHaveBeenCalledWith('old-refresh');
    expect(reply.setCookie).toHaveBeenCalledWith(
      'sb-access-token',
      'fresh-access',
      expect.anything(),
    );
    expect(reply.setCookie).toHaveBeenCalledWith(
      'sb-refresh-token',
      'fresh-refresh',
      expect.anything(),
    );
    expect(me.type).toBe('claimed');
  });

  it('leaves a login with more than five minutes left alone', async () => {
    const reply = makeReply();
    const me = await service.getMe(signedIn(tokenEndingIn(600)), reply as never);

    expect(supabase.refreshSession).not.toHaveBeenCalled();
    expect(reply.setCookie).not.toHaveBeenCalled();
    expect(me.type).toBe('claimed');
  });

  it('keeps a still-valid login when the early renewal is refused', async () => {
    supabase.refreshSession.mockResolvedValue(null);
    const reply = makeReply();
    const me = await service.getMe(signedIn(tokenEndingIn(120)), reply as never);

    expect(reply.setCookie).not.toHaveBeenCalled();
    expect(me.type).toBe('claimed');
  });

  it('keeps a still-valid login when the renewed token does not validate yet', async () => {
    const current = tokenEndingIn(120);
    supabase.getAuthUser.mockImplementation(async (token: string) =>
      token === current ? USER : null,
    );
    const reply = makeReply();
    const me = await service.getMe(signedIn(current), reply as never);

    expect(supabase.refreshSession).toHaveBeenCalledWith('old-refresh');
    expect(reply.setCookie).toHaveBeenCalledWith(
      'sb-access-token',
      'fresh-access',
      expect.anything(),
    );
    expect(me.type).toBe('claimed');
  });

  it('does not renew without a reply to write the cookies to', async () => {
    const me = await service.getMe(signedIn(tokenEndingIn(120)));

    expect(supabase.refreshSession).not.toHaveBeenCalled();
    expect(me.type).toBe('claimed');
  });
});

/**
 * Ruling 302 leans on this order: the browser sends a refused request again when `/me` answers
 * a server error, because the renewed cookies are on that answer. That holds only while `/me`
 * renews the login BEFORE the reads that can fail it (ruling 295).
 */
describe('AuthService.getMe — how old the login is', () => {
  const tokenOf = (claims: object) => jwt.sign({ sub: USER.id, ...claims }, 'test-secret');
  const ageOf = async (accessToken: string) => {
    supabase.getAuthUser.mockResolvedValue(USER);
    const service = new AuthService(
      supabase as never,
      { sendMagicLink: vi.fn() } as never,
      config as never,
      {} as never,
      { pendingFor: vi.fn().mockResolvedValue([]) } as unknown as LegalAcceptanceService,
      {} as never,
    );
    return (await service.getMe(signedIn(accessToken))).login_age_s;
  };

  const now = () => Math.floor(Date.now() / 1000);

  it('counts from the sign-in, not from the token: a renewed one is no new login', async () => {
    const amr = [{ method: 'password', timestamp: now() - 7200 }];
    const age = await ageOf(tokenOf({ iat: now() - 10, amr }));
    expect(age).toBeGreaterThanOrEqual(7200);
    expect(age).toBeLessThan(7205);
  });

  it('is absent for a token that does not say when its login started', async () => {
    for (const claims of [{}, { amr: [] }, { amr: ['password'] }, { amr: [null] }, { amr: 7 }])
      expect(await ageOf(tokenOf(claims))).toBeUndefined();
  });
});

describe('AuthService.getMe — the login is renewed before the reads that can fail', () => {
  it('has set the renewed cookies when the read of the platform role fails', async () => {
    const faulty = {
      getAuthUser: vi.fn().mockResolvedValue(USER),
      refreshSession: vi.fn().mockResolvedValue({
        access_token: 'fresh-access',
        refresh_token: 'fresh-refresh',
        expires_in: 3600,
      }),
      service: seededSupabase({
        global_persons: { rows: [] },
        platform_roles: { data: null, error: { message: 'statement timeout' } },
      }),
    };
    const service = new AuthService(
      faulty as never,
      { sendMagicLink: vi.fn() } as never,
      config as never,
      {} as never,
      {} as LegalAcceptanceService,
      {} as never,
    );
    const reply = makeReply();

    await expect(service.getMe(signedIn(tokenEndingIn(120)), reply as never)).rejects.toThrow(
      'the read of platform_roles: no code',
    );
    expect(reply.setCookie.mock.calls.map(([name, value]) => [name, value])).toEqual([
      ['sb-access-token', 'fresh-access'],
      ['sb-refresh-token', 'fresh-refresh'],
    ]);
  });
});
