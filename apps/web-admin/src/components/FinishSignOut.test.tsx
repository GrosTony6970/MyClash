import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { leaveLogin, owedSignOut, settleSignOut } from '@myclash/api-client';
import { I18nProvider } from '../i18n/I18nProvider';
import { FinishSignOut } from './FinishSignOut';

/**
 * Anna, an organiser, signs out on the club's laptop with no network. Only the server's answer takes her login
 * out of the browser: Ben opened the laptop later, and was Anna. No page works before that sign-out is done.
 * The rules it shares with the public app are tested there (`web-public`, `FinishSignOut.test.tsx`).
 */
const at = vi.hoisted(() => ({ path: '/login' }));
vi.mock('next/navigation', () => ({ usePathname: () => at.path }));
vi.mock('../lib/api-url', () => ({ getPublicApiUrl: () => 'https://api.test' }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const API = 'https://api.test';
/** She left an hour ago. In seconds: the age of a login older than that, and of one made since. */
const LEFT_AGO = 3_600;
const [HERS, SINCE] = [LEFT_AGO + 60, LEFT_AGO - 60];
const server = { isReached: true, fails: false, age: HERS, asked: [] as string[] };
const assign = vi.fn();
const reload = vi.fn();
const pageAsked = vi.fn();
const PAGE = 'A page';
function Page() {
  useEffect(() => pageAsked(), []);
  return <p>{PAGE}</p>;
}

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  Object.assign(server, { isReached: true, fails: false, age: HERS, asked: [] });
  settleSignOut();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (!server.isReached) throw new TypeError('Failed to fetch');
      const path = url.replace(`${API}/api/v1/`, '');
      server.asked.push(`${init?.method ?? 'GET'} ${path}`);
      if (server.fails) return new Response('{}', { status: 503 });
      return Response.json(path === 'me' ? { type: 'claimed', login_age_s: server.age } : {});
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
const wait = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));
async function annaLeft() {
  server.isReached = false;
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() - LEFT_AGO * 1000);
  await leaveLogin(API, 'account', '/login');
  window.dispatchEvent(new Event('pagehide'));
  clock.mockRestore();
  server.isReached = true;
  server.asked = [];
}

describe('an organiser signs out with no network', () => {
  it('leaves the page, and is signed out before the next page works', async () => {
    await annaLeft();
    expect(assign).toHaveBeenCalledWith('/login');
    await open('/org/lyon/events');
    expect(server.asked).toEqual(['GET me', 'POST auth/logout']);
    expect(pageAsked).not.toHaveBeenCalled();
    expect(container.textContent).toBe('Logging out...');
    expect(reload).toHaveBeenCalledTimes(1);
    expect(owedSignOut()).toBeNull();
  });

  it('leaves the page after 5 seconds on wifi that hangs', async () => {
    vi.mocked(fetch).mockImplementation(() => new Promise(() => undefined));
    void leaveLogin(API, 'account', '/login');
    await vi.advanceTimersByTimeAsync(4_999);
    expect(assign).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(assign).toHaveBeenCalledWith('/login');
    expect(owedSignOut()).not.toBeNull();
  });

  // A cookie tells nobody that it changed.
  it.each(['focus', 'pageshow', 'storage'])(
    'is signed out from a page that was open all along, at the window`s "%s"',
    async (event) => {
      await open('/org/lyon/events');
      expect(container.textContent).toBe('A page');
      await annaLeft();
      expect(server.asked).toEqual([]);
      await act(async () => void window.dispatchEvent(new Event(event)));
      expect(server.asked).toEqual(['GET me', 'POST auth/logout']);
      expect(container.textContent).toBe('Logging out...');
    },
  );

  it('does not end the login of whoever signed in since, in any of our apps', async () => {
    await annaLeft();
    server.age = SINCE;
    await open('/org/lyon/events');
    expect(server.asked).toEqual(['GET me']);
    expect(owedSignOut()).toBeNull();
    expect(container.textContent).toBe('A page');
  });

  it('holds a page when the server fails, and lets both sign-in forms go', async () => {
    await annaLeft();
    server.fails = true;
    await open('/admin/users');
    expect(container.textContent).toBe('Logging out...');
    for (const form of ['/login', '/signup']) {
      await open(form);
      expect(container.textContent).toBe('A page');
      server.asked = [];
      await wait(20_000);
      expect(server.asked, 'asks no more behind the form').toEqual([]);
    }
  });

  it.each(['/display/m1', '/display/wall/e1', '/auth/oauth/callback', '/signup/oauth/callback'])(
    'neither holds %s nor asks there: a TV screen, or a new login that lands',
    async (path) => {
      await annaLeft();
      await open(path);
      await wait(20_000);
      expect(container.textContent).toBe('A page');
      expect(server.asked).toEqual([]);
    },
  );
});

describe('the wiring of the app', () => {
  const root = join(__dirname, '..', '..');
  const read = (file: string) => readFileSync(join(root, file), 'utf8');
  const sources = ['app', 'src'].flatMap((dir) =>
    (readdirSync(join(root, dir), { recursive: true }) as string[])
      .map((file) => join(dir, file).replaceAll('\\', '/'))
      .filter((file) => /\.tsx?$/.test(file) && !file.includes('.test.')),
  );

  it('every "Log out" goes through the one sign-out, and no screen has its own', () => {
    expect(sources.length).toBeGreaterThan(100);
    expect(sources.filter((file) => read(file).includes('auth/logout'))).toEqual([]);
    expect(
      sources.filter((file) =>
        read(file).includes("await leaveLogin(apiUrl, 'account', '/login');"),
      ),
    ).toEqual([
      'src/components/LeagueWorkspaceShell.tsx',
      'src/components/OrganizerAdminShell.tsx',
      'src/components/SuperAdminShell.tsx',
    ]);
  });

  it('the root layout holds the whole page, its banners included', () => {
    expect(read('app/layout.tsx')).toMatch(
      /<FinishSignOut>\s+<ToastProvider>\s+<RuntimeBanner \/>\s+<LegalUpdateBanner \/>\s+\{children\}/,
    );
  });

  it('the terms banner ends its read of the login with the page', () => {
    const banner = read('app/_components/LegalUpdateBanner.tsx');
    expect(banner).toContain('signal: controller.signal');
    expect(banner).toContain('return () => controller.abort();');
  });
});
