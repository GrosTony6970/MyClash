/**
 * The public pages of an Event over an API that refuses one read: the page says that a part is missing,
 * never that there is none. The Event itself is read, so the page is drawn.
 */
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTranslator, getMessages } from '@myclash/i18n';
import { I18nProvider } from '../../../src/i18n/I18nProvider';
import type * as EventHeaderModule from './_components/EventHeader';

const marks = vi.hoisted(() => ({ failed: false }));
vi.mock('@/lib/page-reads', () => ({
  readFailed: () => {
    marks.failed = true;
  },
  everyReadCame: () => !marks.failed,
}));
// An async server part, which the static renderer cannot draw: here only whether the page has it.
vi.mock('@/components/PartsNotLoaded', () => ({
  PartsNotLoaded: () => (marks.failed ? <p>PARTS NOT LOADED</p> : null),
}));
vi.mock('./_components/EventHeader', async (importOriginal) => ({
  ...(await importOriginal<typeof EventHeaderModule>()),
  EventHeader: () => null,
}));
vi.mock('@/components/WholePage', () => ({ WholePage: () => <p>WHOLE PAGE</p> }));
vi.mock('next/headers', () => ({ cookies: async () => ({ getAll: () => [] }) }));
vi.mock('@/lib/login-cookie', () => ({
  requestLoginHeader: async () => ({}),
  loginCookieHeader: () => ({}),
}));
vi.mock('./display/NowLiveSection', () => ({ NowLiveSection: () => null }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/e/fal',
  useRouter: () => ({ refresh: () => undefined }),
  notFound: () => {
    throw new Error('NOT FOUND');
  },
}));
vi.mock('@myclash/next-i18n/server', () => ({
  getServerT: async () => createTranslator(getMessages('en')),
  resolveServerLocale: async () => 'en',
}));

const EVENT = {
  id: 'ev-1',
  name: 'FAL',
  status: 'published',
  start_date: '2027-05-01',
  end_date: '2027-05-01',
  organizations: null,
};
const STANDINGS = { tournament: { id: 't-1', name: 'Longsword' } };
/** The figures of a Fighter with no hit. */
const EMPTY_COUNTS = {
  ...{ doubles: 0, byValue: [], blowsGiven: 0, blowsReceived: 0, afterblowsReceivedTotal: 0 },
  ...{ pointsGiven: 0, pointsReceived: 0, totalExchanges: 0, hitRatio: 0, pointRatio: 0 },
};
const HOURS = { dayStartTime: '08:00', dayEndTime: '19:00', dayHours: [] };

/** The read that is refused, by the end of its address; null when every read comes. */
let refused: RegExp | null;
beforeEach(() => {
  marks.failed = false;
  refused = null;
  vi.stubGlobal('fetch', async (input: string) => {
    const { pathname } = new URL(input);
    if (refused?.test(pathname)) return new Response('{}', { status: 503 });
    if (/\/events\/fal$/.test(pathname)) return Response.json(EVENT);
    if (/\/standings$/.test(pathname)) return Response.json(STANDINGS);
    if (/\/programme\/config$/.test(pathname)) return Response.json(HOURS);
    if (/\/stats\/overview$/.test(pathname)) return Response.json({ topFighters: [] });
    if (/\/stats\/fighters$/.test(pathname))
      return Response.json({ fighters: [], afterblow: { valuation: null, fixedValue: null } });
    if (/\/target-values$/.test(pathname))
      return Response.json({ maxValue: null, distribution: [], hunters: [], byTarget: [] });
    return Response.json([]);
  });
});
afterEach(() => vi.unstubAllGlobals());

const params = Promise.resolve({ eventSlug: 'fal', tournamentSlug: 'longsword' });
type Page = (props: { params: typeof params }) => Promise<ReactNode>;
const draw = async (load: () => Promise<{ default: unknown }>) => {
  const page = (await load()).default as Page;
  return renderToStaticMarkup(<I18nProvider locale="en">{await page({ params })}</I18nProvider>);
};

/** The page, each read it may lose, and what it says when there is none. */
const PAGES: [string, () => Promise<{ default: unknown }>, RegExp[], string][] = [
  [
    'participants',
    () => import('./participants/page'),
    [/\/participants$/],
    'No participants registered yet.',
  ],
  ['Tournaments', () => import('./tournaments/page'), [/\/tournaments$/], 'No tournaments yet.'],
  [
    'Workshops',
    () => import('./workshops/page'),
    [/\/public-workshops$/],
    'No workshops match your search.',
  ],
  [
    'timetable of the Tournaments',
    () => import('./schedule/tournaments/page'),
    [/\/ev-1\/schedule$/, /\/lices$/, /\/programme$/, /\/programme\/config$/],
    'Not scheduled',
  ],
  [
    'timetable of the Workshops',
    () => import('./schedule/workshops/page'),
    [/\/public-workshops$/, /\/public-workshop-breaks$/, /\/venues$/],
    'Not scheduled',
  ],
  [
    'statistics',
    () => import('./t/[tournamentSlug]/stats/page'),
    [/\/stats\/fighters$/, /\/stats\/overview$/],
    'No stats yet.',
  ],
];

describe.each(PAGES)('the page of the %s', (_what, load, reads, none) => {
  it('says "none" when there is none', async () => {
    const html = await draw(load);
    expect(html).toContain(none);
    expect(html).toContain('WHOLE PAGE');
    expect(html).not.toContain('PARTS NOT LOADED');
  });

  it.each(reads)('never says "none" when %s was refused', async (read) => {
    refused = read;
    const html = await draw(load);
    expect(html).toContain('PARTS NOT LOADED');
    expect(html).not.toContain(none);
    expect(html).not.toContain('WHOLE PAGE');
  });
});

it('shows the figures that came when only the target values were refused', async () => {
  const answer = globalThis.fetch;
  vi.stubGlobal('fetch', async (input: string) =>
    /\/stats\/fighters$/.test(input)
      ? Response.json({
          fighters: [
            {
              ...EMPTY_COUNTS,
              registrationId: 'r-1',
              givenName: 'Lea',
              familyName: 'Roux',
              clubName: null,
            },
          ],
          afterblow: { valuation: 'fixed', fixedValue: 1 },
        })
      : answer(input),
  );
  refused = /\/target-values$/;
  const html = await draw(() => import('./t/[tournamentSlug]/stats/page'));
  expect(html).toContain('PARTS NOT LOADED');
  expect(html).toContain('Roux');
});

describe('the display hub', () => {
  it('of an Event that was not read is the error page, never "not found"', async () => {
    refused = /\/events\/fal$/;
    await expect(draw(() => import('./display/page'))).rejects.toThrow('failed');
  });

  it('of no Event is "not found"', async () => {
    vi.stubGlobal('fetch', async () => new Response('{}', { status: 404 }));
    await expect(draw(() => import('./display/page'))).rejects.toThrow('NOT FOUND');
  });
});
