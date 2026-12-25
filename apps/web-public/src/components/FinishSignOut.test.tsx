// @vitest-environment jsdom
import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18nProvider';
import { endGuestSession, signOut } from '../lib/phone-alerts';
import { FinishSignOut } from './FinishSignOut';
import { forgetSchedules, owedSignOut, thisPhoneIsOf } from './me/schedule-copy';

/**
 * Anna signs out in the hall with no network. Only the server's answer takes her login out of the browser,
 * so it stayed: when the wifi came back, Ben opened the app and was Anna. The phone notes that the sign-out
 * is owed, and does it before a page shows anything.
 */
const at = vi.hoisted(() => ({ path: '/login' }));
vi.mock('next/navigation', () => ({ usePathname: () => at.path }));
vi.mock('../lib/api-url', () => ({ getPublicApiUrl: () => 'https://api.test' }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ANNA = 'a1b2c3d4-0000-4000-8000-000000000001';
const BEN = 'b7b2c3d4-0000-4000-8000-000000000002';

/** The server: who the browser's login says it is, and whether the phone reaches it. */
const server = {
  isReached: true,
  who: { type: 'anonymous' } as Record<string, unknown>,
  asked: [] as string[],
};
const account = (id: string) => ({ type: 'claimed', user: { id, email: 'x@example.test' } });
const GUEST = { type: 'guest', person: { id: 'p-1' } };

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
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Opens a page, or moves to it inside the app. */
const open = (path: string) => {
  at.path = path;
  return act(async () =>
    root.render(
      <I18nProvider locale="en">
        <FinishSignOut>
          <Page key={path} />
        </FinishSignOut>
      </I18nProvider>,
    ),
  );
};
/** She leaves with no network; the page goes, as a browser says it. */
async function leaveWithNoNetwork(leave: () => Promise<void>) {
  server.isReached = false;
  await leave();
  window.dispatchEvent(new Event('pagehide'));
  server.asked = [];
}
async function annaLeft() {
  server.who = account(ANNA);
  thisPhoneIsOf(ANNA);
  await leaveWithNoNetwork(() => signOut('https://api.test', '/login'));
}

describe('a sign-out with no network', () => {
  it('is done at the next page with a network, before that page asks for anything', async () => {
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

  it('shows the page while there is still none, and is done when the network comes back', async () => {
    await annaLeft();
    await open('/login');
    expect(container.textContent).toBe('A page');
    expect(owedSignOut()).not.toBeNull();
    server.isReached = true;
    await act(async () => window.dispatchEvent(new Event('online')));
    expect(server.asked).toEqual(['GET me', 'POST auth/logout']);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('is tried again at each move inside the app: a phone does not always say that the network is back', async () => {
    await annaLeft();
    await open('/login');
    server.isReached = true;
    await open('/');
    expect(server.asked).toEqual(['GET me', 'POST auth/logout']);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('stays owed when the server fails', async () => {
    await annaLeft();
    server.isReached = true;
    vi.mocked(fetch).mockImplementation(async (url) =>
      String(url).endsWith('/me')
        ? Response.json(account(ANNA))
        : new Response('{}', { status: 503 }),
    );
    await open('/');
    expect(reload).not.toHaveBeenCalled();
    expect(owedSignOut()).not.toBeNull();
    expect(container.textContent).toBe('A page');
  });

  it('is the same for a guest who ends her session', async () => {
    server.who = GUEST;
    await leaveWithNoNetwork(() => endGuestSession('https://api.test', '/e/fal/home'));
    server.isReached = true;
    await open('/e/fal/home');
    expect(server.asked).toEqual(['GET me', 'DELETE guest-sessions/me']);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('is done when the phone did not know who she was', async () => {
    server.who = account(ANNA);
    await leaveWithNoNetwork(() => signOut('https://api.test', '/login'));
    server.isReached = true;
    await open('/');
    expect(server.asked).toEqual(['GET me', 'POST auth/logout']);
  });
});

describe('whoever is signed in since stays signed in', () => {
  it.each<[string, Record<string, unknown>]>([
    ['Ben, from another app', account(BEN)],
    ['a guest', GUEST],
    ['nobody: the request went through after all', { type: 'anonymous' }],
  ])('%s', async (_who, who) => {
    await annaLeft();
    Object.assign(server, { isReached: true, who });
    await open('/');
    expect(server.asked).toEqual(['GET me']);
    expect(reload).not.toHaveBeenCalled();
    expect(owedSignOut()).toBeNull();
    expect(container.textContent).toBe('A page');
  });

  it('an account, when it is a guest session that is owed', async () => {
    server.who = GUEST;
    await leaveWithNoNetwork(() => endGuestSession('https://api.test', '/'));
    Object.assign(server, { isReached: true, who: account(ANNA) });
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
      return Response.json(account(ANNA));
    });
    await open('/');
    expect(server.asked).toEqual(['GET me']);
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('a sign-out the server heard', () => {
  it('owes nothing, and the next page asks nothing more', async () => {
    server.who = account(ANNA);
    thisPhoneIsOf(ANNA);
    await signOut('https://api.test', '/');
    window.dispatchEvent(new Event('pagehide'));
    expect(owedSignOut()).toBeNull();
    server.asked = [];
    await open('/');
    expect(server.asked).toEqual([]);
    expect(pageAsked).toHaveBeenCalledTimes(1);
  });

  it('late, once the page was changing: owes nothing either', async () => {
    vi.useFakeTimers();
    try {
      let answer: (value: Response) => void = () => undefined;
      vi.mocked(fetch).mockImplementation(() => new Promise((done) => (answer = done)));
      void signOut('https://api.test', '/');
      await vi.advanceTimersByTimeAsync(5_000);
      expect(owedSignOut()).not.toBeNull();
      answer(Response.json({ ok: true }));
      await vi.advanceTimersByTimeAsync(0);
      window.dispatchEvent(new Event('pagehide'));
      expect(owedSignOut()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('names nobody: the note is two characters of the account', async () => {
    await annaLeft();
    expect(owedSignOut()).toBe('a1');
    expect(JSON.stringify(Object.entries(localStorage))).not.toContain(ANNA);
  });
});
