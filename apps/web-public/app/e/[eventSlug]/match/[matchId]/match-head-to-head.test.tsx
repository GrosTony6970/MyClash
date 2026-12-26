// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import type { HeadToHead } from '@myclash/types/head-to-head';
import { I18nProvider } from '../../../../../src/i18n/I18nProvider';
import { BoutHeadToHead } from './match-head-to-head';
import { mapMatchRow } from './match-row';
import MatchPage from './(bout)/page';

/**
 * The bouts between two fighters on a bout's page: the server page reads them with the login and
 * hands them down; the block follows a bout that ends, or is corrected, while the page is open.
 */
const wire = vi.hoisted(() => ({
  bindings: [] as Array<{ spec: Record<string, string>; handler: (payload: unknown) => void }>,
}));
vi.mock('../../../../../src/lib/supabase', () => {
  const channel = {
    on: (_kind: string, spec: Record<string, string>, handler: (payload: unknown) => void) => {
      wire.bindings.push({ spec, handler });
      return channel;
    },
    subscribe: () => channel,
  };
  return { supabase: { channel: () => channel, removeChannel: async () => undefined } };
});
vi.mock('../../../../../src/lib/supabase-browser', () => ({
  useRealtimeDisabled: () => false,
  useRealtimeWithFallback: () => null,
}));
vi.mock('../../../../../src/lib/api-url', () => ({
  getPublicApiUrl: () => 'https://api.test',
  getServerApiUrl: () => 'http://api.internal',
}));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (name === 'sb-access-token' ? { value: 'tok' } : undefined),
  }),
  headers: async () => new Headers(),
}));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PATH = '/api/v1/matches/m-1/head-to-head';
const met = (meetings: number): HeadToHead => ({
  shown: true,
  nameA: 'Martin',
  nameB: 'Dupont',
  count: { meetings, winsA: meetings, winsB: 0, draws: 0, doubleLosses: 0 },
  lines: [],
});
const ROW = {
  id: 'm-1',
  status: 'running',
  red_score: 4,
  blue_score: 2,
  red_registration_id: 'red',
  blue_registration_id: 'blue',
};
const SUMMARY = {
  roundCode: 'LSW-P1-M1',
  matchLabel: 'L1-P1-M01',
  redName: 'Martin',
  blueName: 'Dupont',
  eventTimezone: 'Europe/Paris',
  referees: [],
  bestOf: 1,
  phaseType: 'pool',
  matchFormat: null,
  scoringConfig: null,
};
const OVER = { ...ROW, status: 'completed', winner_registration_id: 'red' };

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.mocked(apiRequest).mockReset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const show = (row: Record<string, unknown>, initial: HeadToHead | null = met(2)) =>
  act(async () =>
    root.render(
      <I18nProvider locale="en">
        <BoutHeadToHead
          matchId="m-1"
          match={mapMatchRow(row)}
          initial={initial}
          returnTo="/e/fal/match/m-1"
        />
      </I18nProvider>,
    ),
  );
const heading = () => container.querySelector('h2')?.textContent;
const reads = () => vi.mocked(apiRequest).mock.calls.map(([api, path]) => [api, path]);
/** Each read waits until the test answers it, in the order it chooses. */
function answersLater() {
  const waiting: Array<(result: unknown) => void> = [];
  vi.mocked(apiRequest).mockImplementation(
    () => new Promise((done) => waiting.push(done as never)) as never,
  );
  return (nth: number, data: HeadToHead) =>
    act(async () => waiting[nth]!({ ok: true, data }) as never);
}

const page = (row: Record<string, unknown> = ROW, held: Promise<void> = Promise.resolve()) => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url.endsWith('/m-1')) await held;
      const answer = url.endsWith('/m-1') ? row : url.endsWith('/summary') ? SUMMARY : [];
      return new Response(JSON.stringify(answer));
    }),
  );
  return MatchPage({
    params: Promise.resolve({ eventSlug: 'fal', matchId: 'm-1' }),
    searchParams: Promise.resolve({}),
  });
};

describe('the server read', () => {
  it('asks with the login, and hands the answer down', async () => {
    vi.mocked(apiRequest).mockImplementation(
      async (_api, path) => ({ ok: true, data: path === PATH ? met(2) : [] }) as never,
    );

    const drawn = await page();

    expect(drawn.props.initialHeadToHead).toEqual(met(2));
    expect(vi.mocked(apiRequest).mock.calls.filter(([, path]) => path === PATH)).toEqual([
      [
        'http://api.internal',
        PATH,
        {
          next: { revalidate: 0 },
          headers: { cookie: 'sb-access-token=tok' },
          signal: expect.any(AbortSignal),
        },
      ],
    ]);
  });

  it.each([
    [
      'a team bout',
      {
        red_team_id: 'team-a',
        blue_team_id: 'team-b',
        red_registration_id: null,
        blue_registration_id: null,
      },
    ],
    ['a side not known yet', { blue_registration_id: null }],
  ])('asks nothing for %s', async (_case, over) => {
    vi.mocked(apiRequest).mockResolvedValue({ ok: true, data: [] } as never);
    const drawn = await page({ ...ROW, ...over });
    expect(drawn.props.initialHeadToHead).toBeNull();
    expect(reads().filter(([, path]) => path === PATH)).toEqual([]);
  });

  it('does not hold the score for a slow answer: 3 seconds, then a page with no block', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const wait = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort());
    vi.mocked(apiRequest).mockImplementation(((_api: string, path: string, init?: RequestInit) =>
      path !== PATH
        ? Promise.resolve({ ok: true, data: [] })
        : init?.signal?.aborted
          ? Promise.resolve({ ok: false, kind: 'aborted' })
          : new Promise(() => undefined)) as never);

    const drawn = await page();

    expect(wait).toHaveBeenCalledWith(3_000);
    expect(drawn.props.initialHeadToHead).toBeNull();
  });

  it("asks after the bout's own answer, never beside it", async () => {
    vi.mocked(apiRequest).mockResolvedValue({ ok: true, data: [] } as never);
    let land: () => void = () => undefined;
    const drawn = page(ROW, new Promise<void>((done) => (land = done)));
    await new Promise((done) => setTimeout(done, 0));
    expect(reads().filter(([, path]) => path === PATH)).toEqual([]);
    land();
    await drawn;
    expect(reads().filter(([, path]) => path === PATH)).toHaveLength(1);
  });

  it.each([
    ['error' as const, { ok: false, kind: 'network' }, 'network'],
    // An API older than the route: a warning, not an error.
    ['warn' as const, { ok: false, kind: 'http', status: 404, body: null }, 'http'],
  ])('a failed read is a console.%s, and the page is drawn', async (level, failed, why) => {
    vi.mocked(apiRequest).mockImplementation(
      async (_api, path) => (path === PATH ? failed : { ok: true, data: [] }) as never,
    );
    const logged = vi.spyOn(console, level).mockImplementation(() => undefined);

    const drawn = await page();

    expect(drawn.props.initialHeadToHead).toBeNull();
    expect(logged).toHaveBeenCalledWith('[head-to-head] the read failed', { path: PATH, why });
  });
});

describe('the whole page', () => {
  it('draws the block last, and the live row of the bout reaches it', async () => {
    wire.bindings = [];
    let answer = met(2);
    vi.mocked(apiRequest).mockImplementation(
      async (_api, path) => ({ ok: true, data: path === PATH ? answer : [] }) as never,
    );
    const drawn = await page();
    await act(async () => root.render(<I18nProvider locale="en">{drawn}</I18nProvider>));

    const block = container.querySelector('[data-testid="head-to-head"]');
    expect(block?.textContent).toContain('They have met 2 times');
    expect(block?.parentElement?.lastElementChild).toBe(block);

    answer = met(3);
    const matches = wire.bindings.find(({ spec }) => spec['table'] === 'matches');
    await act(async () => matches?.handler({ new: OVER }));
    expect(block?.textContent).toContain('They have met 3 times');
  });
});

describe('the block on the page', () => {
  it.each([
    ['nothing to show', { shown: false } as const],
    ['a failed read', null],
  ])('is not there for %s', async (_case, initial) => {
    await show(ROW, initial);
    expect(container.innerHTML).toBe('');
  });

  it('knows whose page it is: two who never met have their first meeting', async () => {
    await show(ROW, met(0));
    expect(heading()).toBe('First meeting on MyClash');
  });

  it('asks for nothing while the bout is fought', async () => {
    await show(ROW);
    await show({ ...ROW, red_score: 5 });
    await show({ ...ROW, status: 'paused' });
    expect(heading()).toBe('They have met 2 times');
    expect(reads()).toEqual([]);
  });

  it('asks once more when the bout ends, and again when its result is corrected', async () => {
    const answer = answersLater();
    await show(ROW);
    await show(OVER);
    await show({ ...OVER });
    expect(reads()).toEqual([['https://api.test', PATH]]);
    // The last answer stays until the new one lands.
    expect(heading()).toBe('They have met 2 times');
    await answer(0, met(3));
    expect(heading()).toBe('They have met 3 times');

    await show({ ...OVER, winner_registration_id: 'blue', end_reason: 'override' });
    expect(reads()).toHaveLength(2);
  });

  it('keeps the answer of the result shown now, whichever lands last', async () => {
    const answer = answersLater();
    await show(ROW);
    await show(OVER);
    await show({ ...OVER, winner_registration_id: 'blue' });
    await answer(1, met(4));
    await answer(0, met(3));
    expect(heading()).toBe('They have met 4 times');
  });

  it('is gone when the new read fails: never a count that leaves out the bout above it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(apiRequest).mockResolvedValue({ ok: false, kind: 'network' } as never);
    await show(ROW);
    await show(OVER);
    expect(container.innerHTML).toBe('');
  });

  it.each([
    ['reopened', { ...OVER, status: 'paused' }],
    ['voided', { ...OVER, status: 'voided' }],
  ])('a completed bout %s asks again, and leaves the count', async (_case, row) => {
    const answer = answersLater();
    await show(OVER, met(3));
    await show(row, met(3));
    await answer(0, met(2));
    expect(heading()).toBe('They have met 2 times');
  });

  it('shows the block when a side is filled', async () => {
    const answer = answersLater();
    await show({ ...ROW, blue_registration_id: null }, null);
    expect(reads()).toEqual([]);
    await show(ROW, null);
    await answer(0, met(2));
    expect(heading()).toBe('They have met 2 times');
  });

  it('another fighter on a side: the old pair is gone before the new answer lands', async () => {
    const answer = answersLater();
    await show(ROW);
    await show({ ...ROW, blue_registration_id: 'durand' });
    expect(container.innerHTML).toBe('');
    await answer(0, { ...met(1), shown: true, nameB: 'Durand' } as HeadToHead);
    expect(container.textContent).toContain('Durand 0');
  });
});
