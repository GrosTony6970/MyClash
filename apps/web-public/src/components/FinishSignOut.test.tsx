// @vitest-environment jsdom
import { act, useEffect } from 'react';
import { createRoot, hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { owedSignOut, settleSignOut } from '@myclash/api-client';
import { I18nProvider } from '../i18n/I18nProvider';
import { endGuestSession, signOut } from '../lib/phone-alerts';
import { FinishSignOut } from './FinishSignOut';
import { forgetSchedules } from './me/schedule-copy';

/**
 * Anna signs out in the hall with no network. Only the server's answer takes her login out of the browser,
 * so it stayed: when the wifi came back, Ben opened the app and was Anna. The phone notes that the sign-out
 * is owed, and no page works before it is done.
 */
const at = vi.hoisted(() => ({ path: '/login' }));
vi.mock('next/navigation', () => ({ usePathname: () => at.path }));
vi.mock('../lib/api-url', () => ({ getPublicApiUrl: () => 'https://api.test' }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ANNA = 'a1b2c3d4-0000-4000-8000-000000000001';
const BEN = 'b7b2c3d4-0000-4000-8000-000000000002';
/** She left an hour ago. In seconds: the age of a login older than that, and of one made since. */
const LEFT_AGO = 3_600;
const [HERS, SINCE] = [LEFT_AGO + 60, LEFT_AGO - 60];

/** The server: who the browser's login says it is, and whether the phone reaches it. */
const server = {
  isReached: true,
  who: { type: 'anonymous' } as Record<string, unknown>,
  asked: [] as string[],
};
const account = (id: string, login_age_s?: number) => ({
  type: 'claimed',
  login_age_s,
  user: { id, email: 'x@example.test' },
});
const guest = (login_age_s: number) => ({ type: 'guest', login_age_s, person: { id: 'p-1' } });

const assign = vi.fn();
const reload = vi.fn();
const pageAsked = vi.fn();
/** Any page: it asks for the things of whoever is signed in. */
function Page() {
  useEffect(() => pageAsked(), []);
  return <p>A page</p>;
}

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  at.path = '/login';
  Object.assign(server, { isReached: true, who: { type: 'anonymous' }, asked: [] });
  localStorage.clear();
  settleSignOut();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (!server.isReached) throw new TypeError('Failed to fetch');
      const path = url.replace('https://api.test/api/v1/', '');
      server.asked.push(`${init?.method ?? 'GET'} ${path}`);
      if (path === 'me') return Response.json(server.who);
      server.who = { type: 'anonymous' };
      return Response.json({ ok: true });
    }),
  );
  vi.stubGlobal('location', { ...window.location, assign, reload });
  for (const seen of [assign, reload, pageAsked]) seen.mockReset();
  container = document.createElement('div');
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const app = (path: string) => (
  <I18nProvider locale="en">
    <FinishSignOut>
      <Page key={path} />
    </FinishSignOut>
  </I18nProvider>
);
/** Opens a page, or moves to it inside the app. */
const open = (path: string) => {
  at.path = path;
  return act(async () => root.render(app(path)));
};
const wait = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));
/** She leaves with no network; the page goes, as a browser says it. */
async function leaveWithNoNetwork(leave: () => Promise<void>) {
  server.isReached = false;
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() - LEFT_AGO * 1000);
  await leave();
  window.dispatchEvent(new Event('pagehide'));
  clock.mockRestore();
  server.asked = [];
}
async function annaLeft() {
  server.who = account(ANNA, HERS);
  await leaveWithNoNetwork(() => signOut('https://api.test', '/login'));
}

describe('a sign-out with no network', () => {
  it('is done at the next page with a network, before that page works', async () => {
    await annaLeft();
    expect(assign).toHaveBeenCalledWith('/login');
    server.isReached = true;
    await open('/me');
    expect(server.asked).toEqual(['GET me', 'POST auth/logout']);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(pageAsked).not.toHaveBeenCalled();
    expect(container.textContent).toBe('Logging out...');
    expect(owedSignOut()).toBeNull();
  });

  it('is done at a page load: the page the server drew starts once, then is held', async () => {
    await annaLeft();
    server.isReached = true;
    at.path = '/e/fal/home';
    act(() => root.unmount());
    container.innerHTML = renderToString(app(at.path));
    expect(container.textContent).toBe('A page');
    const faults = vi.spyOn(console, 'error');
    await act(async () => {
      root = hydrateRoot(container, app(at.path));
    });
    expect(faults).not.toHaveBeenCalled();
    expect(container.textContent).toBe('Logging out...');
    expect(server.asked).toEqual(['GET me', 'POST auth/logout']);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('shows the page while there is still none, and is done when the network comes back', async () => {
    await annaLeft();
    await open('/');
    expect(container.textContent).toBe('A page');
    expect(owedSignOut()).not.toBeNull();
    server.isReached = true;
    await wait(4_999);
    expect(server.asked).toEqual([]);
    await wait(1);
    expect(server.asked).toEqual(['GET me', 'POST auth/logout']);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('is tried again at once at each move inside the app', async () => {
    await annaLeft();
    await open('/leagues');
    server.isReached = true;
    await open('/');
    expect(server.asked).toEqual(['GET me', 'POST auth/logout']);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('holds the page of a server that is slow or in trouble, and asks again until it is done', async () => {
    await annaLeft();
    server.isReached = true;
    vi.mocked(fetch).mockImplementation(async (url) =>
      String(url).endsWith('/me')
        ? Response.json(account(ANNA, HERS))
        : new Response('{}', { status: 503 }),
    );
    await open('/');
    expect(reload).not.toHaveBeenCalled();
    expect(owedSignOut()).not.toBeNull();
    expect(container.textContent).toBe('Logging out...');
    // Now it is slow: the browser ends the read after 5 seconds.
    vi.mocked(fetch).mockRejectedValue(new DOMException('ended', 'TimeoutError'));
    await wait(5_000);
    expect(container.textContent).toBe('Logging out...');
    expect(pageAsked).not.toHaveBeenCalled();
    vi.mocked(fetch).mockImplementation(async (url) =>
      Response.json(String(url).endsWith('/me') ? account(ANNA, HERS) : { ok: true }),
    );
    await wait(5_000);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(owedSignOut()).toBeNull();
  });

  it('holds the page shown with no network once a server answers, and fails', async () => {
    await annaLeft();
    await open('/');
    expect(container.textContent).toBe('A page');
    vi.mocked(fetch).mockImplementation(async () => new Response('{}', { status: 503 }));
    await wait(5_000);
    expect(container.textContent).toBe('Logging out...');
  });

  it('ends the login whatever the phone`s clock says: only how long ago she left counts', async () => {
    // Its clock is two days late, then as late when it asks.
    const late = () => new Date().getTime() - 2 * 24 * 3_600_000;
    vi.spyOn(Date, 'now').mockImplementation(late);
    await annaLeft();
    vi.spyOn(Date, 'now').mockImplementation(late);
    server.isReached = true;
    await open('/');
    expect(server.asked).toEqual(['GET me', 'POST auth/logout']);
  });

  it('is done at the sign-in page too: it links to the organisers` app, where the login works', async () => {
    await annaLeft();
    await open('/login');
    expect(container.textContent).toBe('A page');
    server.isReached = true;
    await wait(5_000);
    expect(server.asked).toEqual(['GET me', 'POST auth/logout']);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('lets the sign-in page go when the server fails, and asks no more behind the form', async () => {
    await annaLeft();
    vi.mocked(fetch).mockImplementation(async () => new Response('{}', { status: 503 }));
    await open('/login');
    expect(container.textContent).toBe('A page');
    const asked = vi.mocked(fetch).mock.calls.length;
    await wait(20_000);
    expect(vi.mocked(fetch).mock.calls.length).toBe(asked);
    expect(owedSignOut()).not.toBeNull();
  });

  it('gives each request 30 seconds of its own: a slow server is heard', async () => {
    await annaLeft();
    server.isReached = true;
    const limits = vi.spyOn(AbortSignal, 'timeout');
    await open('/');
    expect(limits.mock.calls).toEqual([[30_000], [30_000]]);
  });

  it('does not hold a page for ever in a browser that cannot ask, nor a TV screen, nor a Google sign-in', async () => {
    await annaLeft();
    server.isReached = true;
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
      throw new TypeError('not a function');
    });
    await open('/');
    expect(container.textContent).toBe('A page');
    vi.mocked(AbortSignal.timeout).mockRestore();
    for (const path of ['/e/fal/lice/1/display', '/auth/oauth/callback']) {
      await open(path);
      expect(container.textContent).toBe('A page');
      await wait(20_000);
      expect(server.asked).toEqual([]);
    }
  });

  it('is the same for a guest who ends her session', async () => {
    server.who = guest(HERS);
    await leaveWithNoNetwork(() => endGuestSession('https://api.test', '/e/fal/home'));
    server.isReached = true;
    await open('/e/fal/home');
    expect(server.asked).toEqual(['GET me', 'DELETE guest-sessions/me']);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('is done too when the server names nobody: her login could not be renewed just then', async () => {
    await annaLeft();
    Object.assign(server, { isReached: true, who: { type: 'anonymous' } });
    await open('/');
    expect(server.asked).toEqual(['GET me', 'POST auth/logout']);
    expect(owedSignOut()).toBeNull();
  });

  it('is done for the guest too, who left before an account did', async () => {
    await leaveWithNoNetwork(() => endGuestSession('https://api.test', '/'));
    await annaLeft();
    server.isReached = true;
    server.who = account(ANNA, SINCE);
    await open('/');
    expect(owedSignOut()?.login).toBe('guest');
    await wait(5_000);
    expect(owedSignOut()).toBeNull();
    expect(server.asked).toEqual(['GET me', 'GET me']);
  });

  it('is over when the server knows of no guest session to end', async () => {
    await leaveWithNoNetwork(() => endGuestSession('https://api.test', '/'));
    vi.mocked(fetch).mockImplementation(async (url) =>
      String(url).endsWith('v1/me')
        ? Response.json({ type: 'anonymous' })
        : new Response('{}', { status: 401 }),
    );
    await open('/');
    expect(owedSignOut()).toBeNull();
  });

  it('is done for a login made just before she left: its age is in whole seconds', async () => {
    await annaLeft();
    Object.assign(server, { isReached: true, who: account(ANNA, LEFT_AGO - 0.5) });
    await open('/');
    expect(server.asked).toEqual(['GET me', 'POST auth/logout']);
  });

  it('is done when the server cannot say how old the login is', async () => {
    server.who = account(ANNA);
    await leaveWithNoNetwork(() => signOut('https://api.test', '/login'));
    server.isReached = true;
    await open('/');
    expect(server.asked).toEqual(['GET me', 'POST auth/logout']);
  });
});

describe('whoever is signed in since stays signed in', () => {
  it.each<[string, Record<string, unknown>]>([
    ['Ben, in another app', account(BEN, SINCE)],
    ['Anna herself, in another app', account(ANNA, SINCE)],
  ])('%s', async (_who, who) => {
    await annaLeft();
    Object.assign(server, { isReached: true, who });
    await open('/');
    expect(server.asked).toEqual(['GET me']);
    expect(reload).not.toHaveBeenCalled();
    expect(owedSignOut()).toBeNull();
    expect(container.textContent).toBe('A page');
  });

  it('another guest, when it is a guest session that is owed', async () => {
    await leaveWithNoNetwork(() => endGuestSession('https://api.test', '/'));
    Object.assign(server, { isReached: true, who: guest(SINCE) });
    await open('/');
    expect(server.asked).toEqual(['GET me']);
    expect(owedSignOut()).toBeNull();
  });

  it('an account, when it is a guest session that is owed', async () => {
    await leaveWithNoNetwork(() => endGuestSession('https://api.test', '/'));
    Object.assign(server, { isReached: true, who: account(ANNA, HERS) });
    await open('/');
    expect(server.asked).toEqual(['GET me']);
    expect(owedSignOut()).toBeNull();
  });

  it('Anna herself, by a mailed link: its page is not held, and a sign-in removes the note', async () => {
    await annaLeft();
    server.isReached = true;
    await open('/auth/signed-in');
    expect(container.textContent).toBe('A page');
    expect(server.asked).toEqual([]);
    // What that page, and each sign-in form, does.
    forgetSchedules();
    await open('/me');
    expect(server.asked).toEqual([]);
    expect(container.textContent).toBe('A page');
  });

  it('Anna, who signs in while the phone still asks', async () => {
    await annaLeft();
    server.isReached = true;
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      server.asked.push(`${init?.method ?? 'GET'} ${String(url).split('/v1/')[1]}`);
      forgetSchedules();
      return Response.json(account(ANNA, HERS));
    });
    await open('/');
    expect(server.asked).toEqual(['GET me']);
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('a sign-out the server heard', () => {
  it('owes nothing, and the next page asks nothing more', async () => {
    server.who = account(ANNA, HERS);
    await signOut('https://api.test', '/');
    // Read again by the page that is going.
    localStorage.setItem('myclash:schedule:fal', 'hers');
    window.dispatchEvent(new Event('pagehide'));
    expect(localStorage.getItem('myclash:schedule:fal')).toBeNull();
    expect(owedSignOut()).toBeNull();
    server.asked = [];
    await open('/');
    expect(server.asked).toEqual([]);
    expect(pageAsked).toHaveBeenCalledTimes(1);
  });

  it('late, once the page was changing: owes nothing either', async () => {
    let answer: (value: Response) => void = () => undefined;
    vi.mocked(fetch).mockImplementation(() => new Promise((done) => (answer = done)));
    void signOut('https://api.test', '/');
    await vi.advanceTimersByTimeAsync(5_000);
    expect(owedSignOut()).not.toBeNull();
    answer(Response.json({ ok: true }));
    await vi.advanceTimersByTimeAsync(0);
    window.dispatchEvent(new Event('pagehide'));
    expect(owedSignOut()).toBeNull();
  });

  it('names nobody: the note is the kind of login and when she left, and all else goes', async () => {
    await annaLeft();
    expect({ ...localStorage }).toEqual({
      'myclash:departed': expect.any(String),
    });
    expect(document.cookie).toMatch(/^mc_signed_out=\d{13}$/);
  });
});
