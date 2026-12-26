import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { owedSignOut, oweSignOut, settleSignOut } from './owed-note';
import { renewLogin } from './renew-login';
import { finishSignOut } from './sign-out';

/**
 * Anna signs out of the organisers' app with no network. The login serves every app of the domain, so the note
 * must too: kept for one app, Ben opened the public app and was Anna. A guest's login is of the public app's
 * host alone: the organisers' app would remove that note, and Nia would stay signed in.
 */
const AT = 1766700000000;
const ADMIN = 'https://admin.example.org';
/** The browser's jar: each cookie under its name and the domain, or the one host, it was written for. */
const kept = new Map<string, string>();
let here = '';
let last = '';
/** Read by a test instead of what is kept, when it is set. */
let jar: string | null = null;

function at(address: string): void {
  const { hostname, protocol } = new URL(address);
  here = hostname;
  vi.stubGlobal('window', { location: { hostname, protocol } });
}
const reaches = (domain: string) => here === domain || here.endsWith(`.${domain}`);

beforeEach(() => {
  kept.clear();
  jar = null;
  vi.stubGlobal('document', {
    get cookie() {
      if (jar !== null) return jar;
      const seen = [...kept].filter(([key]) => {
        const [, where, scope] = key.split(' ');
        return scope === 'host' ? where === here : reaches(where!);
      });
      return seen.map(([key, value]) => `${key.split(' ')[0]}=${value}`).join('; ');
    },
    set cookie(value: string) {
      last = value;
      const [, name, content] = /^([^=]+)=([^;]*)/.exec(value)!;
      const domain = /Domain=([^;]+)/.exec(value)?.[1];
      // Refused by a browser: a domain the page is not under, a public ending, a part of a number.
      const isEnding = ['org', 'localhost', 'uk', 'co.uk'].includes(domain ?? '');
      if (domain && (isEnding || !reaches(domain) || !/\.[a-z]+$/.test(domain))) return;
      const key = domain ? `${name} ${domain} domain` : `${name} ${here} host`;
      if (value.includes('Max-Age=0')) kept.delete(key);
      else kept.set(key, content!);
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('the note of an account', () => {
  /** Where she leaves and its API, then where the next person comes. */
  const [admin, app] = ['https://admin.example.org', 'https://app.example.org'];
  const stack = ['https://admin.my.localhost', 'https://my.localhost'] as const;
  it.each<[string, string, string, string]>([
    ['from the organisers` app to the public app', admin, admin, app],
    ['from the public app to the organisers` app', app, app, admin],
    ['in the test stack, whose public app is the domain itself', stack[0], stack[0], stack[1]],
    ['the other way there', stack[1], stack[1], stack[0]],
    ['the same, asking the API`s own host', stack[1], 'https://api.my.localhost', stack[0]],
    [
      'under an ending of two parts',
      'https://admin.club.co.uk',
      'https://admin.club.co.uk',
      'https://app.club.co.uk',
    ],
    ['asked by the staff app, of its own host', 'https://staff.example.org', '', app],
    [
      'on a developer`s computer',
      'http://localhost:3003',
      'http://localhost:4000',
      'http://localhost:3001',
    ],
    [
      'the same, by its number',
      'http://192.168.1.5:3003',
      'http://192.168.1.5:4000',
      'http://192.168.1.5:3001',
    ],
  ])('is known, and settled for all: %s', (_what, left, api, opened) => {
    at(left);
    oweSignOut(api, { login: 'account', at: AT });
    at(opened);
    expect(owedSignOut()).toEqual({ login: 'account', at: AT });
    settleSignOut('account');
    expect(kept.size).toBe(0);
  });

  it('is of the page`s host when the API is of another domain', () => {
    at(admin);
    oweSignOut('https://api.elsewhere.net', { login: 'account', at: AT });
    expect([...kept.keys()]).toEqual(['mc_signed_out admin.example.org host']);
  });

  it('stays as long as the login it is about', () => {
    at(admin);
    oweSignOut(admin, { login: 'account', at: AT });
    expect(last).toBe(
      `mc_signed_out=${AT}; Path=/; Max-Age=2592000; SameSite=Lax; Domain=example.org; Secure`,
    );
    at('http://localhost:3003');
    oweSignOut('http://localhost:4000', { login: 'account', at: AT });
    expect(last).toBe(`mc_signed_out=${AT}; Path=/; Max-Age=2592000; SameSite=Lax`);
  });
});

describe('the note of a guest', () => {
  it('is of the one host her login is of, where no other app can see it', () => {
    at('https://app.example.org');
    oweSignOut('https://app.example.org', { login: 'guest', at: AT });
    at(ADMIN);
    expect(owedSignOut()).toBeNull();
    settleSignOut();
    at('https://app.example.org');
    expect(owedSignOut()).toEqual({ login: 'guest', at: AT });
  });

  it('goes with the other one at a sign-in there', () => {
    at('https://app.example.org');
    for (const login of ['guest', 'account'] as const)
      oweSignOut('https://app.example.org', { login, at: AT });
    settleSignOut('account');
    expect(owedSignOut()?.login).toBe('guest');
    settleSignOut();
    expect(kept.size).toBe(0);
  });
});

describe('the note of a PIN session', () => {
  const STAFF = 'https://staff.example.org';
  it('is of the one host its session is of, and is asked for by name', () => {
    at(STAFF);
    oweSignOut('', { login: 'staff', at: AT });
    expect([...kept.keys()]).toEqual(['mc_staff_left staff.example.org host']);
    // The organisers' app holds no page for it, and an account's sign-in does not take its place.
    expect(owedSignOut()).toBeNull();
    settleSignOut();
    expect(owedSignOut(['staff', 'account'])).toEqual({ login: 'staff', at: AT });
    settleSignOut('staff');
    expect(kept.size).toBe(0);
  });
});

describe('reading it', () => {
  const [account, guest] = [
    { login: 'account', at: AT },
    { login: 'guest', at: AT },
  ];
  it.each<[string, string, unknown]>([
    ['an account', `mc_signed_out=${AT}`, account],
    ['a guest', `mc_guest_left=${AT}`, guest],
    ['both: the account first', `mc_guest_left=${AT}; mc_signed_out=${AT}`, account],
    ['among others', `mc_locale=fr; mc_signed_out=${AT}; mc_theme=dark`, account],
    ['none', 'mc_locale=fr', null],
    ['settled', 'mc_signed_out=', null],
    ['no time', 'mc_signed_out=yesterday', null],
    ['another cookie that ends the same', `x_mc_signed_out=${AT}`, null],
  ])('%s', (_what, cookies, read) => {
    jar = cookies;
    expect(owedSignOut()).toEqual(read);
  });

  it('owes nothing on a server, where there is no jar', () => {
    vi.unstubAllGlobals();
    expect(owedSignOut()).toBeNull();
    expect(() => oweSignOut(ADMIN, { login: 'account', at: AT })).not.toThrow();
  });
});

describe('a login that was left', () => {
  it('is renewed, but by a page that is ending it at that very moment', async () => {
    const fetchMock = vi.fn(async () => Response.json({ type: 'claimed' }));
    vi.stubGlobal('fetch', fetchMock);
    at(ADMIN);
    jar = `mc_signed_out=${AT}`;
    await expect(renewLogin(ADMIN)).resolves.toBe(true);

    // The page is held: what it asked before is refused, and a renewal could land after the sign-out.
    let answer: (res: Response) => void = () => undefined;
    fetchMock.mockImplementation(() => new Promise((done) => (answer = done)));
    const ending = finishSignOut(ADMIN);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await expect(renewLogin(ADMIN)).resolves.toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // The server fails: the note stays, and the login is renewed as before (the pad's queue needs it).
    answer(Response.json({}, { status: 503 }));
    await expect(ending).resolves.toBe('failed');
    fetchMock.mockImplementation(async () => Response.json({ type: 'claimed' }));
    await expect(renewLogin(ADMIN)).resolves.toBe(true);
  });
});
