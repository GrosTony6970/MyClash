// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, createElement, useEffect, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { oweSignOut, owedSignOut, settleSignOut, type LoginKind } from '@myclash/api-client';
import LicePickerPage from '../../app/lices/page';
import RootPage from '../../app/page';
import { I18nProvider } from '../i18n/I18nProvider';
import { offlineResponse } from '../offline/failure-kind';
import { whileSigningIn } from '../lib/finish-sign-out';
import { FinishSignOut } from './FinishSignOut';

/**
 * Anna, an organiser, logged out of her app while the wifi was down: only the server's answer takes her login out
 * of the browser. Whoever opened the staff app next chose a piste, and scored, as Anna. The doors of this app end
 * that login first. A piste and a bout are never held, never loaded again and never ask: the pad comes first.
 */
const at = vi.hoisted(() => ({ path: '/', replace: vi.fn() }));
vi.mock('next/navigation', () => ({
  usePathname: () => at.path,
  useRouter: () => ({ replace: at.replace, push: vi.fn() }),
}));
vi.mock('next/image', () => ({ default: () => null }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** She left an hour ago. In seconds: the age of a login older than that, and of one made since. */
const LEFT_AGO = 3_600;
const [HERS, SINCE] = [LEFT_AGO + 60, LEFT_AGO - 60];

/** The server, and what stands between it and the tablet. */
let network: 'good' | 'none' | 'hangs' | 'server fault';
/** The wait for a slow answer of `/me` (ms). */
let slow: number;
let age: number;
let asked: string[];
const reload = vi.fn();
const pageAsked = vi.fn();
function Page() {
  useEffect(() => pageAsked(), []);
  return 'A page';
}

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  [network, age, asked, slow] = ['good', HERS, [], 0];
  oweSignOut('', { login: 'account', at: Date.now() - LEFT_AGO * 1000 });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  // As a browser's, on the clock of the test.
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
    const clock = new AbortController();
    setTimeout(() => clock.abort(new DOMException('ended', 'TimeoutError')), ms);
    return clock.signal;
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      asked.push(`${init?.method ?? 'GET'} ${url.replace('/api/v1/', '')}`);
      const wait = network === 'hangs' ? 1e9 : url.endsWith('/me') ? slow : 0;
      if (wait > 0)
        await new Promise((done, cut) => {
          setTimeout(done, wait);
          init?.signal?.addEventListener('abort', () => cut(init.signal!.reason));
        });
      // What the worker of this app answers with no network: \`fetch\` does not throw.
      if (network === 'none') return offlineResponse();
      if (network === 'server fault') return new Response('{}', { status: 500 });
      return Response.json(url.endsWith('/me') ? { type: 'claimed', login_age_s: age } : {});
    }),
  );
  for (const seen of [reload, pageAsked, at.replace]) seen.mockReset();
  container = document.createElement('div');
  root = createRoot(container);
});
afterEach(async () => {
  act(() => root.unmount());
  // A door that still asks is heard out: the next test has its own.
  await vi.advanceTimersByTimeAsync(20_000);
  settleSignOut();
  settleSignOut('staff');
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** The address of the page, for the app's router and for the browser. */
function goTo(path: string) {
  at.path = path;
  vi.stubGlobal('location', { ...window.location, pathname: path, search: '', reload });
}
const draw = (page: ReactNode) =>
  act(async () => root.render(createElement(I18nProvider, { locale: 'en', children: page })));
const open = (path: string) => {
  goTo(path);
  return draw(createElement(FinishSignOut, { children: createElement(Page, { key: path }) }));
};
const wait = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));

describe('a door of the staff app, with a sign-out that is owed', () => {
  it.each(['/', '/lices', '/staff', '/staff/', '/staff/lices'])(
    '%s, drawn for an account, ends that login before it works, then is loaded again',
    async (door) => {
      await open(door);
      expect(asked, 'the PIN session is left alone').toEqual(['GET me', 'POST auth/logout']);
      expect(pageAsked).not.toHaveBeenCalled();
      expect(reload).toHaveBeenCalledTimes(1);
      expect(owedSignOut()).toBeNull();
    },
  );

  it.each(['/desk', '/gear', '/photos', '/login', '/staff/login'])(
    '%s ends that login before it works, and is not loaded again: a PIN is typed, a desk is in use',
    async (door) => {
      slow = 100;
      await open(door);
      expect(container.textContent).toBe('Logging out...');
      await wait(100);
      expect(asked).toEqual(['GET me', 'POST auth/logout']);
      expect(container.textContent).toBe('A page');
      expect(pageAsked).toHaveBeenCalledTimes(1);
      expect(reload).not.toHaveBeenCalled();
      expect(owedSignOut()).toBeNull();
    },
  );

  it('opens at once with no network, and is done when it is back', async () => {
    network = 'none';
    await open('/');
    expect(container.textContent).toBe('A page');
    expect(owedSignOut()).not.toBeNull();
    network = 'good';
    asked = [];
    await wait(5_000);
    expect(asked).toEqual(['GET me', 'POST auth/logout']);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('opens after 5 seconds on a wifi with no internet, which answers nothing', async () => {
    network = 'hangs';
    await open('/');
    await wait(4_999);
    expect(container.textContent).toBe('Logging out...');
    await wait(1);
    expect(container.textContent).toBe('A page');
  });

  // Left to run, that `/me` would end the login with nobody there to load the page again, and a renewal by the
  // page shown meanwhile would bring it back, with nothing owed any more.
  it('ends a request whose time is up: an answer after 5 seconds does nothing', async () => {
    slow = 6_000;
    await open('/');
    await wait(9_999);
    expect(container.textContent).toBe('A page');
    expect(asked).toEqual(['GET me']);
    expect(owedSignOut()).not.toBeNull();
    slow = 0;
    await wait(1);
    expect(asked).toEqual(['GET me', 'GET me', 'POST auth/logout']);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it.each(['/', '/lices', '/desk', '/login'])(
    '%s opens when the server is in trouble, stays, and is done behind the page',
    async (door) => {
      network = 'server fault';
      await open(door);
      expect(container.textContent).toBe('A page');
      await wait(20_000);
      expect(pageAsked).toHaveBeenCalledTimes(1);
      expect(owedSignOut()).not.toBeNull();
      network = 'good';
      await wait(5_000);
      expect(owedSignOut()).toBeNull();
    },
  );

  it('does not end the login of an organiser who signed in since', async () => {
    age = SINCE;
    await open('/lices');
    expect(asked).toEqual(['GET me']);
    expect(owedSignOut()).toBeNull();
    expect(container.textContent).toBe('A page');
  });
});

it('two doors, one after the other, ask once between them', async () => {
  slow = 1_000;
  await open('/');
  await open('/desk');
  await wait(1_000);
  expect(asked).toEqual(['GET me', 'POST auth/logout']);
  expect(container.textContent).toBe('A page');
  expect(reload).not.toHaveBeenCalled();
});

/** Anna tapped "Log out" of a PIN session with no network. */
describe('a door, with the sign-out of a PIN session that is owed', () => {
  const left = (...logins: LoginKind[]) => {
    settleSignOut();
    for (const login of logins) oweSignOut('', { login, at: Date.now() - LEFT_AGO * 1000 });
  };
  const isOwed = (login: LoginKind) => owedSignOut([login]) !== null;

  it.each(['/', '/lices', '/desk', '/gear', '/photos', '/staff/desk'])(
    '%s ends it before it works, then is loaded again; no account is asked about, or ended',
    async (door) => {
      left('staff');
      await open(door);
      expect(asked).toEqual(['POST staff-auth/logout']);
      expect(pageAsked).not.toHaveBeenCalled();
      expect(reload).toHaveBeenCalledTimes(1);
      expect(isOwed('staff')).toBe(false);
    },
  );

  it('the sign-in ends it, and is not loaded again: a PIN is being typed', async () => {
    left('staff');
    await open('/login');
    expect(asked).toEqual(['POST staff-auth/logout']);
    expect(container.textContent).toBe('A page');
    expect(reload).not.toHaveBeenCalled();
  });

  it('opens with no network, and a page drawn for her meanwhile is loaded again once it is done', async () => {
    left('staff');
    network = 'none';
    await open('/desk');
    expect(container.textContent).toBe('A page');
    network = 'good';
    await wait(5_000);
    expect(isOwed('staff')).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('ends both when an account was left too', async () => {
    left('staff', 'account');
    await open('/login');
    expect(asked).toEqual(['POST staff-auth/logout', 'GET me', 'POST auth/logout']);
    expect(isOwed('staff') || isOwed('account')).toBe(false);
  });

  it('waits 5 seconds once on a wifi with no internet, though two are owed', async () => {
    left('staff', 'account');
    network = 'hangs';
    await open('/');
    await wait(5_000);
    expect(container.textContent).toBe('A page');
    expect(asked).toEqual(['POST staff-auth/logout']);
  });

  it('loads her page again when the account cannot be ended yet, and asks for it there', async () => {
    left('staff', 'account');
    vi.mocked(fetch).mockImplementation(async (url) =>
      String(url).includes('staff-auth')
        ? Response.json({ ok: true })
        : new Response('{}', { status: 500 }),
    );
    await open('/desk');
    expect(reload).toHaveBeenCalledTimes(1);
    expect(isOwed('staff')).toBe(false);
    expect(isOwed('account')).toBe(true);
  });

  // Heard after his sign-in, her sign-out would take Ben's session out of the tablet.
  it('a PIN sign-in waits for a sign-out on its way, and none starts before its answer', async () => {
    left('staff');
    network = 'server fault';
    await open('/login');
    asked = [];
    network = 'hangs';
    await wait(5_000);
    expect(asked, 'the door asks again behind the form').toEqual(['POST staff-auth/logout']);

    let answer: () => void = () => undefined;
    const signIn = vi.fn(() => new Promise<void>((done) => (answer = done)));
    const signingIn = whileSigningIn(signIn);
    await wait(4_999);
    expect(signIn).not.toHaveBeenCalled();
    await wait(1);
    expect(signIn).toHaveBeenCalledTimes(1);
    await wait(30_000);
    expect(asked, 'nothing is asked beside the sign-in').toHaveLength(1);

    settleSignOut('staff');
    answer();
    await signingIn;
    network = 'good';
    await wait(10_000);
    expect(asked).toHaveLength(1);
  });

  it('is asked for again after a PIN that was refused', async () => {
    left('staff');
    network = 'server fault';
    await open('/login');
    await expect(whileSigningIn(() => Promise.reject(new Error('wrong PIN')))).rejects.toThrow();
    network = 'good';
    await wait(5_000);
    expect(isOwed('staff')).toBe(false);
  });

  it('is not touched at a piste or a bout', async () => {
    left('staff');
    for (const path of ['/lices/l1', '/matches/m1']) {
      await open(path);
      await wait(20_000);
      expect(container.textContent).toBe('A page');
    }
    expect(asked).toEqual([]);
    expect(isOwed('staff')).toBe(true);
  });
});

describe('a piste and a bout, with a sign-out that is owed', () => {
  it.each(['/lices/l1', '/matches/m1', '/staff/lices/l1', '/staff/matches/m1', '/offline'])(
    '%s is not held, asks nothing, and is not loaded again',
    async (path) => {
      await open(path);
      await act(async () => void window.dispatchEvent(new Event('focus')));
      await wait(60_000);
      expect(container.textContent).toBe('A page');
      expect(pageAsked).toHaveBeenCalledTimes(1);
      expect(asked).toEqual([]);
      expect(reload).not.toHaveBeenCalled();
    },
  );

  it('a bout opened while a door still asks is not loaded again', async () => {
    let answer: (me: Response) => void = () => undefined;
    vi.mocked(fetch).mockImplementationOnce(() => new Promise((done) => (answer = done)));
    await open('/lices');
    await open('/matches/m1');
    await act(async () => answer(Response.json({ type: 'claimed', login_age_s: HERS })));
    expect(owedSignOut()).toBeNull();
    expect(reload).not.toHaveBeenCalled();
    expect(container.textContent).toBe('A page');
  });
});

describe('a door that is held leads nowhere as the person who left', () => {
  it.each([
    ['the start page', RootPage],
    ['the list of pistes', LicePickerPage],
  ])('%s: its reads, answered once it is gone, open nothing', async (_name, Door) => {
    const answers: Array<(res: Response) => void> = [];
    vi.mocked(fetch).mockImplementation(() => new Promise((done) => answers.push(done)));
    goTo('/lices');
    await draw(createElement(Door));
    // No PIN session, then her account, which the page is not there to hear of.
    await act(async () => answers[0]!(new Response('{}', { status: 401 })));
    expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).toEqual([
      '/api/v1/staff-auth/me',
      '/api/v1/me',
    ]);
    const { signal } = vi.mocked(fetch).mock.calls[1]![1]!;
    await draw(null);
    // `/me` renews a login: its answer must not bring hers back.
    expect(signal!.aborted).toBe(true);
    await act(async () => answers[1]!(Response.json({ type: 'claimed', user: { id: 'anna' } })));
    expect(at.replace).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

describe('the wiring', () => {
  it('the layout holds the page alone: the drill banner and the heartbeat go on', () => {
    const layout = readFileSync(join(__dirname, '..', '..', 'app', 'layout.tsx'), 'utf8');
    expect(layout).toMatch(
      /<OfflineDrillBanner \/>\s+<FinishSignOut>\{children\}<\/FinishSignOut>\s+<HeartbeatRunner \/>/,
    );
  });
});
