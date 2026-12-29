import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import type * as Ui from '@myclash/ui';
import { agoIso, mkMatch, mkRow, NOW } from '@/lib/live-board/live-board.fixtures';
import { FAILED_READ, openEventPage, type OpenedPage } from '../archived-page.fixtures';
import { LiveBoard } from './LiveBoard';

/**
 * Lateness and staleness are always shown (UX U6, U7). A piste with no scorekeeper was counted
 * neither idle nor late, and a board the server had stopped feeding said so in one small line.
 */
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'club', eventId: 'ev1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@/lib/supabase-browser', () => ({ useRealtimeWithFallback: () => undefined }));
vi.mock('./BoardRowTimeline', () => ({ BoardRowTimeline: () => null }));
vi.mock('@myclash/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof Ui>()),
  useSecondsClock: () => ({
    nowMs: Date.parse('2026-07-21T10:00:00Z'),
    serverNowMs: Date.parse('2026-07-21T10:00:00Z'),
  }),
}));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

const BOARD_READ = '/api/v1/events/ev1/live-board';
const EVENT = { '/api/v1/events/ev1': { id: 'ev1', name: 'Open', status: 'running' } };
const lice = (id: string, name: string) => ({ ...mkRow({}).lice, id, name });
/** A bout that should have started `minutes` ago. */
const waiting = (minutes: number) =>
  mkMatch({ status: 'scheduled', startedAt: null, scheduledAt: agoIso(minutes * 60, NOW) });
const text = () => document.body.textContent ?? '';
const row = (name: string) => document.querySelector(`[data-lice-name="${name}"]`)!;

let page: OpenedPage;
afterEach(() => {
  page.unmount();
  vi.useRealTimers();
});

describe('the Live board says how late each piste is', () => {
  it('from the first minute, in amber past five, with or without a scorekeeper', async () => {
    page = await openEventPage(<LiveBoard slug="club" eventId="ev1" />, {
      ...EVENT,
      [BOARD_READ]: {
        rows: [
          mkRow({ lice: lice('a', 'Piste 1'), currentMatch: waiting(3) }),
          mkRow({ lice: lice('b', 'Piste 2'), currentMatch: waiting(12), scorer: null }),
          mkRow({ lice: lice('c', 'Piste 3'), currentMatch: null, scorer: null }),
        ],
        progress: null,
        accounts: [],
        eventSlug: 'open',
      },
    });
    expect(row('Piste 1').textContent).toContain('due 3 mins ago');
    expect(row('Piste 1').querySelector('.text-warning')).toBeNull();
    expect(row('Piste 2').querySelector('.text-warning')?.textContent).toContain('due 12 mins ago');
    // The state is a word, not only a dot, and the piste nobody scores is counted.
    expect(row('Piste 2').textContent).toContain('No scorer');
    expect(text()).toContain('0 running · 1 idle');
    expect(text()).toContain('1 behind');
    for (const heading of ['State', 'Piste', 'Scorer', 'Tablet']) expect(text()).toContain(heading);
    expect(document.querySelector('h1')?.textContent).toBe('Live');
  });
});

describe('a late piste on the Live board', () => {
  it('leads to its place in the schedule, where the rest of its day is moved', async () => {
    page = await openEventPage(<LiveBoard slug="club" eventId="ev1" />, {
      ...EVENT,
      [BOARD_READ]: {
        rows: [
          mkRow({ lice: lice('a', 'Piste 1'), currentMatch: waiting(3) }),
          mkRow({ lice: lice('b', 'Piste 2'), currentMatch: waiting(12) }),
        ],
        ...{ progress: null, accounts: [], eventSlug: 'open' },
      },
    });
    const move = () =>
      [...document.querySelectorAll('a')].filter((a) => a.textContent!.startsWith('Move the rest'));
    await act(async () => row('Piste 1').querySelector('button')!.click());
    await page.settle();
    expect(move()).toHaveLength(0);
    await act(async () => row('Piste 2').querySelector('button')!.click());
    await page.settle();
    expect(move().map((a) => a.getAttribute('href'))).toEqual([
      '/org/club/events/ev1/schedule?piste=b',
    ]);
  });
});

describe('the Live board that the server stopped feeding', () => {
  it('says when it was read, and says it out loud after two failed reads', async () => {
    // The poll's clock alone is false: the page settles on real time.
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    let down = false;
    page = await openEventPage(<LiveBoard slug="club" eventId="ev1" />, {
      ...EVENT,
      [BOARD_READ]: { rows: [mkRow({})], progress: null, accounts: [], eventSlug: 'open' },
    });
    expect(text()).toMatch(/Updated \d/);
    const others = globalThis.fetch;
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) =>
      down && String(url).endsWith(BOARD_READ)
        ? new Response(JSON.stringify(FAILED_READ), { status: 503 })
        : others(url, init),
    );
    down = true;
    const wait = async () => {
      act(() => void vi.advanceTimersByTime(7_000));
      await page.settle();
    };
    await wait();
    expect(text()).not.toContain('has not changed since');
    await wait();
    expect(text()).toContain('has not changed since');
    expect(document.querySelector('[data-testid="live-row"]')).not.toBeNull();
  });
});
