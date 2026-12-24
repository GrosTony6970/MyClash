// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchMe } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';

/**
 * A page the phone kept, on the page's side: its banner, its mark, and its removal (ruling 1760). The
 * worker writes `data-kept-at` on `<html>`; the page reads it once, when its files load, so each test loads
 * them anew.
 */
let path = '/e/fal/pass';
vi.mock('next/navigation', () => ({ usePathname: () => path }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  fetchMe: vi.fn(() => new Promise(() => undefined)),
  apiRequest: vi.fn(() => new Promise(() => undefined)),
}));
vi.mock('./me/MyEventsNav', () => ({ MyEventsNav: () => null }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const post = vi.fn();
const worker = {
  controller: null as { postMessage: typeof post } | null,
  ready: Promise.resolve({ active: { postMessage: post } }),
  getRegistration: async () => ({ active: { postMessage: post } }),
};
const remove = vi.fn(async (_name: string) => true);
let workerStart = 0;
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.resetModules();
  path = '/e/fal/pass';
  workerStart = 0;
  worker.controller = null;
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: worker });
  vi.stubGlobal('caches', { delete: remove });
  vi.spyOn(performance, 'getEntriesByType').mockImplementation(
    () => [{ workerStart }] as unknown as PerformanceEntryList,
  );
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  delete document.documentElement.dataset['keptAt'];
  delete (navigator as { serviceWorker?: unknown }).serviceWorker;
  window.history.replaceState({}, '', '/');
  localStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  post.mockReset();
  remove.mockClear();
});

/** The browser loads a page: a copy kept at `at`, or the network's. */
function load(at: Date | null) {
  window.history.replaceState({}, '', path);
  if (at) document.documentElement.dataset['keptAt'] = String(at.getTime());
}
async function draw(page: ReactNode, locale: 'en' | 'fr' = 'en') {
  const { I18nProvider } = await import('../i18n/I18nProvider');
  await act(async () => root.render(<I18nProvider locale={locale}>{page}</I18nProvider>));
}
async function banner(locale?: 'en' | 'fr') {
  const { KeptPageBanner } = await import('./KeptPageBanner');
  await draw(<KeptPageBanner />, locale);
  return container.textContent ?? '';
}

describe('the banner above a kept page', () => {
  const NOW = new Date(2026, 11, 24, 14, 0);
  beforeEach(() => vi.useFakeTimers({ now: NOW, toFake: ['Date'] }));

  it('says there is no network, and the hour the page is of', async () => {
    load(new Date(2026, 11, 24, 10, 42));
    expect(await banner()).toContain('No network. This page is as it was at 10:42.');
  });

  it('says the day too when it is another one', async () => {
    load(new Date(2026, 11, 23, 10, 42));
    expect(await banner('fr')).toContain('telle qu’elle était le 23 déc., 10:42.');
  });

  it('is on no page the network gave', async () => {
    load(null);
    expect(await banner()).toBe('');
  });

  it('takes the worker`s attribute off with the first move: it hides the live scores of a copy', async () => {
    const mark = () => document.documentElement.dataset['keptAt'];
    load(new Date(2026, 11, 24, 10, 42));
    await banner();
    expect(mark()).toBeDefined();
    path = '/e/fal/t/longsword';
    await banner();
    expect(mark()).toBeUndefined();
  });

  it('tells the worker of each page he is on: a tap on another one that still waits is no longer his', async () => {
    worker.controller = { postMessage: post };
    load(null);
    await banner();
    await banner();
    path = '/e/fal/home';
    await banner();
    expect(post.mock.calls).toEqual([
      [{ type: 'here', path: '/e/fal/pass' }],
      [{ type: 'here', path: '/e/fal/home' }],
    ]);
  });

  it('is read once: it stays without the attribute', async () => {
    load(new Date(2026, 11, 24, 10, 42));
    await banner();
    delete document.documentElement.dataset['keptAt'];
    expect(await banner()).toContain('10:42');
  });

  it('goes with the first move inside the app, and does not come back with it', async () => {
    load(new Date(2026, 11, 24, 10, 42));
    await banner();
    path = '/e/fal/home';
    expect(await banner()).toBe('');
    path = '/e/fal/pass';
    expect(await banner()).toBe('');
  });
});

describe('two tabs of the list of Events: two pages under one path', () => {
  it('each is kept under its own address, and the banner of a copy goes with a tap on the other', async () => {
    path = '/';
    workerStart = 12;
    load(new Date());
    const { KeptPageBanner } = await import('./KeptPageBanner');
    const { WholePage } = await import('./WholePage');
    const page = (address: string) => (
      <>
        <KeptPageBanner />
        <WholePage address={address} />
      </>
    );
    await draw(page('/'));
    expect(container.textContent).toContain('No network');
    expect(post).not.toHaveBeenCalled();
    await draw(page('/?tab=leagues'));
    expect(container.textContent).toBe('');
    expect(post.mock.calls).toEqual([[{ type: 'keep', path: '/?tab=leagues' }]]);
  });
});

describe('the mark of a good page', () => {
  async function mark() {
    const { WholePage } = await import('./WholePage');
    await draw(<WholePage />);
    return container.innerHTML;
  }
  const KEEP = { type: 'keep', path: '/e/fal/pass' };

  it('is written as the worker looks for it, and shows nothing', async () => {
    load(null);
    expect(await mark()).toBe('<span hidden="" data-whole-page="yes"></span>');
  });

  it('asks the worker to keep the first page of a visit, which came before it', async () => {
    load(null);
    await mark();
    expect(post.mock.calls).toEqual([[KEEP]]);
  });

  it('asks nothing for a page the worker gave', async () => {
    workerStart = 12;
    load(null);
    await mark();
    expect(post).not.toHaveBeenCalled();
  });

  it('asks for a page reached by a tap, whatever gave the first one', async () => {
    workerStart = 12;
    path = '/e/fal/home';
    load(null);
    path = '/e/fal/pass';
    await mark();
    expect(post.mock.calls).toEqual([[KEEP]]);
  });

  it('is drawn all the same in a browser with no worker', async () => {
    delete (navigator as { serviceWorker?: unknown }).serviceWorker;
    load(null);
    expect(await mark()).toContain('data-whole-page');
  });
});

describe('a person leaves the phone', () => {
  const leave = async () => (await import('./me/schedule-copy')).forgetSchedules();

  it('every kept page goes, by the page and by the worker, and so does the list of her Events', async () => {
    localStorage.setItem('myclash:my-events', '[]');
    worker.controller = { postMessage: post };
    await leave();
    expect(remove.mock.calls).toEqual([['myclash-public-pages']]);
    // At once, not after a wait: the page changes right after.
    expect(post.mock.calls).toEqual([[{ type: 'forget' }]]);
    expect(localStorage.getItem('myclash:my-events')).toBeNull();
  });

  it('a worker that does not hold this page yet is told too', async () => {
    await leave();
    await vi.waitFor(() => expect(post.mock.calls).toEqual([[{ type: 'forget' }]]));
  });

  it('throws nowhere: no worker, no kept page, a browser that refuses', async () => {
    const refusal = Promise.reject<boolean>(new DOMException('refused', 'SecurityError'));
    const heard = vi.spyOn(refusal, 'catch');
    remove.mockReturnValueOnce(refusal);
    await leave();
    expect(heard).toHaveBeenCalled();
    delete (navigator as { serviceWorker?: unknown }).serviceWorker;
    await leave();
    vi.unstubAllGlobals();
    await leave();
  });
});

describe('the personal space while `/me` gives no answer', () => {
  async function space() {
    const { PublicPersonalShell } = await import('./PublicPersonalShell');
    await draw(
      <PublicPersonalShell>
        <p>her schedule</p>
      </PublicPersonalShell>,
    );
    expect(fetchMe).toHaveBeenCalled();
    return container.textContent ?? '';
  }
  beforeEach(() => {
    path = '/me/events/fal/schedule';
  });

  it('shows a page the phone kept', async () => {
    load(new Date());
    expect(await space()).toContain('her schedule');
  });

  it('forgets another account`s things before it draws the page', async () => {
    localStorage.setItem('myclash:whose', 'anna');
    localStorage.setItem('myclash:my-events', '[]');
    vi.mocked(fetchMe).mockResolvedValueOnce({
      ok: true,
      data: { type: 'claimed', user: { id: 'ben' } },
    } as never);
    load(null);
    expect(await space()).toContain('her schedule');
    expect(localStorage.getItem('myclash:my-events')).toBeNull();
    expect(localStorage.getItem('myclash:whose')).toBe('ben');
  });

  it('holds back a page the network gave: nobody said who is here', async () => {
    load(null);
    expect(await space()).not.toContain('her schedule');
  });
});
