// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../../../../src/i18n/I18nProvider';
import MatchPage from './(bout)/page';

/**
 * A bout whose hits or cards the server page could not read: 5 to 2 must never stand over "no exchanges".
 * The live channel brings only the next hit, so the page asks again by itself; a finished bout has no
 * channel, and there the button asks.
 */
const wire = vi.hoisted(() => ({ status: null as ((status: string) => void) | null }));
vi.mock('../../../../../src/lib/supabase', () => {
  const channel = {
    on: () => channel,
    subscribe: (callback: (status: string) => void) => {
      wire.status = callback;
      return channel;
    },
  };
  return { supabase: { channel: () => channel, removeChannel: async () => undefined } };
});
vi.mock('../../../../../src/lib/supabase-browser', () => ({
  useRealtimeDisabled: () => false,
  useRealtimeWithFallback: () => null,
}));
vi.mock('../../../../../src/lib/api-url', () => ({
  getPublicApiUrl: () => 'https://api.test',
  getServerApiUrl: () => 'https://api.test',
}));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));

const HIT = {
  id: 'x-1',
  sequence: 1,
  type: 'clean',
  voided: false,
  occurredAt: '2027-05-01T10:00:00Z',
  scoringSide: 'red',
  scoreDelta: 5,
  clockTimeMs: 12_000,
  round_number: 1,
};
const UNREAD = 'This part could not load.';
const NONE = 'No exchanges';

let status: 'running' | 'completed';
let refused: string[];
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  vi.stubGlobal('fetch', async (url: string) => {
    const what = new URL(url).pathname.split('/').pop()!;
    if (refused.includes(what)) return new Response('{}', { status: 503 });
    if (what === 'm-1') return Response.json({ id: 'm-1', status, red_score: 5, blue_score: 2 });
    if (what === 'summary')
      return Response.json({
        roundCode: 'LSW-P1-M1',
        redName: 'Ada',
        blueName: 'Mary',
        referees: [],
      });
    return Response.json(what === 'exchanges' ? [HIT] : []);
  });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function open() {
  const page: ReactNode = await MatchPage({
    params: Promise.resolve({ eventSlug: 'fal', matchId: 'm-1' }),
    searchParams: Promise.resolve({}),
  });
  await act(async () => root.render(<I18nProvider locale="en">{page}</I18nProvider>));
  await act(async () => wire.status?.('SUBSCRIBED'));
}
const said = () => host.textContent ?? '';
const rows = () => host.querySelectorAll('ol li, ul li').length;

describe('a bout whose hits were not read', () => {
  it('that is finished says so, never "no exchanges"; Try again brings them', async () => {
    status = 'completed';
    refused = ['exchanges'];
    await open();
    expect(said()).toContain(UNREAD);
    expect(said()).not.toContain(NONE);

    refused = [];
    const button = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Try again')!;
    await act(async () => button.click());
    expect(said()).not.toContain(UNREAD);
    expect(rows()).toBeGreaterThan(0);
  });

  it('that runs reads them again by itself, with the live channel up', async () => {
    status = 'running';
    refused = ['exchanges'];
    await open();
    expect(said()).toContain(UNREAD);
    await act(() => vi.advanceTimersByTimeAsync(15_000));
    expect(said()).toContain(UNREAD);

    refused = [];
    await act(() => vi.advanceTimersByTimeAsync(15_000));
    expect(said()).not.toContain(UNREAD);
    expect(rows()).toBeGreaterThan(0);
  });
});

describe('a bout whose cards were not read', () => {
  it('keeps its hits, and says that a part is missing', async () => {
    status = 'completed';
    refused = ['penalties'];
    await open();
    expect(said()).toContain(UNREAD);
    expect(rows()).toBeGreaterThan(0);
  });
});

describe('a bout with no hit yet', () => {
  it('says "no exchanges", and no failure', async () => {
    status = 'running';
    refused = [];
    vi.stubGlobal('fetch', async (url: string) =>
      Response.json(
        url.endsWith('/m-1')
          ? { id: 'm-1', status }
          : url.endsWith('/summary')
            ? { roundCode: '', redName: 'Ada', blueName: 'Mary', referees: [] }
            : [],
      ),
    );
    await open();
    expect(said()).toContain(NONE);
    expect(said()).not.toContain(UNREAD);
  });
});
