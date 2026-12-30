// @vitest-environment jsdom
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import type * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTranslator, getMessages } from '@myclash/i18n';
import { WholePage } from '@/components/WholePage';

/**
 * The phone keeps a page only when it holds the mark (`WholePage`), and a page holds it only when each of
 * its reads came: "no Tournaments yet", drawn while the API was down, must not take the place of a good
 * copy. Each page is drawn with every read good, then once more for each of its reads, that one failing.
 */
const request = vi.hoisted(() => ({ memo: new Map<unknown, unknown>() }));
// On the server React's `cache` holds for one request; elsewhere it holds nothing.
vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof React>()),
  cache:
    (read: (...args: unknown[]) => unknown) =>
    (...args: unknown[]) => {
      const key = [read.toString(), ...args].join('|');
      if (!request.memo.has(key)) request.memo.set(key, read(...args));
      return request.memo.get(key);
    },
}));
vi.mock('@/lib/supabase-browser', () => ({ useRealtimeWithFallback: () => null }));
vi.mock('@/lib/login-cookie', () => ({ requestLoginHeader: async () => ({ cookie: 'a member' }) }));
vi.mock('@myclash/next-i18n/server', () => ({
  getServerT: async () => createTranslator(getMessages('en')),
  resolveServerLocale: async () => 'en',
}));

const TOURNAMENT = {
  id: 't-1',
  name: 'Longsword',
  weapon: 'longsword',
  rulesetCode: 'TF_v1',
  status: 'running',
  rulesetRepins: [],
  entrantKind: 'individual',
};
const TEAM = {
  tournament: { name: 'Team Open', status: 'running' },
  team: {
    sideId: 'x',
    name: 'Lyon',
    slug: 'lyon',
    colour: null,
    logoUrl: null,
    size: 3,
    captainName: null,
    members: [],
    outStatus: null,
  },
  bouts: [],
  scorers: null,
};
/** What the API answers, by the end of the address; an empty list for the rest. */
const answers = (kind: 'individual' | 'team') =>
  [
    [
      /\/events\/fal$/,
      {
        id: 'ev-1',
        name: 'FAL',
        status: 'running',
        photo_mode: 'live',
        start_date: '2027-05-01',
        end_date: '2027-05-01',
        organizations: null,
      },
    ],
    [
      /\/standings$/,
      {
        tournament: { ...TOURNAMENT, entrantKind: kind },
        pools: [{ id: 'p-1', name: 'Pool 1', round: 1, members: [], referees: [], standings: [] }],
        bracketSlots: [],
        bracketSize: 0,
        bracketRounds: 0,
        seatedEntrantIds: [],
      },
    ],
    [/\/programme\/config$/, { dayStartTime: '08:00', dayEndTime: '19:00', dayHours: [] }],
    [/\/teams\/lyon$/, TEAM],
    [/\/live-state$/, { currentBlock: null, nextBlock: null, lices: [] }],
    [/tournament_recap/, null],
    [/pool-standings$/, { columns: [], rows: [], pools: [] }],
    [/final-ranking$/, { decided: false, entries: [] }],
    [/fighters\/public/, { items: [] }],
    [/stats\/overview$/, { tournamentId: 't-1', topFighters: [] }],
    [/stats\/fighters$/, { fighters: [], afterblow: { valuation: null, fixedValue: null } }],
    [/stats\/target-values$/, { maxValue: null, distribution: [], hunters: [], byTarget: [] }],
  ] as const;

let asked: string[];
/** Every read answers, but the one of `failing`. */
function api(kind: 'individual' | 'team', failing: string | null, how: 'refused' | 'cut') {
  asked = [];
  request.memo.clear();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const { pathname, search } = new URL(input);
      const address = pathname + search;
      asked.push(address);
      // The Event is a draft: only a member of its club reads it.
      const isEvent = /\/events\/(fal|slug\/fal|ev-1)(\/|$)/.test(pathname);
      if (isEvent && !new Headers(init?.headers).has('cookie'))
        return new Response('{}', { status: 404 });
      if (address === failing) {
        if (how === 'cut') throw new TypeError('fetch failed');
        return new Response('{}', { status: 503 });
      }
      const found = answers(kind).find(([address]) => address.test(pathname));
      return Response.json(found ? found[1] : []);
    }),
  );
}

/** The marks in what a page drew, its own server parts drawn too. */
async function marks(node: ReactNode): Promise<ReactElement<{ address?: string }>[]> {
  if (Array.isArray(node)) return (await Promise.all(node.map(marks))).flat();
  if (!isValidElement<{ children?: ReactNode }>(node)) return [];
  if (node.type === WholePage) return [node as ReactElement<{ address?: string }>];
  const isServerPart =
    typeof node.type === 'function' && node.type.constructor.name === 'AsyncFunction';
  if (isServerPart)
    return marks(await (node.type as (p: unknown) => Promise<ReactNode>)(node.props));
  return marks(node.props.children);
}

const params = { eventSlug: 'fal', tournamentSlug: 'longsword', teamSlug: 'lyon' };
type Page = (props: never) => Promise<ReactNode>;
const PAGES: [string, () => Promise<{ default: unknown }>, ('individual' | 'team')?][] = [
  ['the list of Events', () => import('./page')],
  ['the Event home', () => import('./e/[eventSlug]/home/page')],
  ['the Tournaments', () => import('./e/[eventSlug]/tournaments/page')],
  ['the participants', () => import('./e/[eventSlug]/participants/page')],
  ['the Workshops', () => import('./e/[eventSlug]/workshops/page')],
  ['the photos', () => import('./e/[eventSlug]/photos/page')],
  ['the Tournaments` programme', () => import('./e/[eventSlug]/schedule/tournaments/page')],
  ['the Workshops` programme', () => import('./e/[eventSlug]/schedule/workshops/page')],
  ['a Tournament', () => import('./e/[eventSlug]/t/[tournamentSlug]/(tournament)/page')],
  [
    'a team Tournament',
    () => import('./e/[eventSlug]/t/[tournamentSlug]/(tournament)/page'),
    'team',
  ],
  ['its statistics', () => import('./e/[eventSlug]/t/[tournamentSlug]/stats/page')],
  ['a team', () => import('./e/[eventSlug]/t/[tournamentSlug]/team/[teamSlug]/page')],
];
afterEach(() => vi.unstubAllGlobals());

describe.each(PAGES)('%s', (_name, load, kind = 'individual') => {
  /** The number of marks, or 0 for a page that ended in the error page. */
  async function drawn(
    failing: string | null = null,
    how: 'refused' | 'cut' = 'refused',
    search = {},
  ) {
    const page = (await load()).default as Page;
    api(kind, failing, how);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const props = { params: Promise.resolve(params), searchParams: Promise.resolve(search) };
    try {
      return (await marks(await page(props as never))).length;
    } catch (error) {
      if (failing === null) throw error;
      return 0;
    }
  }

  it('holds the mark when every read came, and never when one of them failed', async () => {
    expect(await drawn()).toBe(1);
    const reads = [...new Set(asked)];
    expect(reads.length).toBeGreaterThan(0);
    for (const read of reads) {
      expect(await drawn(read, 'refused'), `${read} refused`).toBe(0);
      expect(await drawn(read, 'cut'), `${read} cut`).toBe(0);
    }
    if (_name === 'a Tournament')
      expect(reads).toEqual(
        expect.arrayContaining([
          '/api/v1/tournaments/t-1/pool-standings?mode=overall',
          '/api/v1/tournaments/t-1/pool-standings?mode=by-pool',
          '/api/v1/tournaments/t-1/final-ranking',
        ]),
      );
  });
});

describe('the list of Events', () => {
  const at = async (search: Record<string, string>) => {
    const { default: page } = await import('./page');
    api('individual', null, 'refused');
    const found = await marks(await page({ searchParams: Promise.resolve(search) }));
    return found.map((mark) => mark.props.address);
  };
  it('is kept under its tab, and not at all once it is filtered', async () => {
    expect(await at({})).toEqual(['/']);
    expect(await at({ tab: 'leagues' })).toEqual(['/?tab=leagues']);
    expect(await at({ tab: 'nonsense' })).toEqual(['/']);
    expect(await at({ q: 'lyon' })).toEqual([]);
  });
});
