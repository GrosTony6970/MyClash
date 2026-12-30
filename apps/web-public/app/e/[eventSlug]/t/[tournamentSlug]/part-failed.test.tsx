// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../../../../src/i18n/I18nProvider';
import { FinalRankingTab } from './FinalRankingTab';
import { PoolMatchesView } from './PoolMatchesView';
import { StandingsView } from './StandingsView';
import { StatsTab } from './StatsTab';
import { SwissPodiumPanel } from './SwissPodiumPanel';
import { SwissRoundsView } from './SwissRoundsView';
import type { FirstStandings } from './tournament-standings';

/**
 * A tab whose read failed says so. Before, Bob on dead wifi read "Final ranking will appear here once
 * every match is complete" on a Tournament that was over, and "Loading" for ever on the standings.
 */
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../../../../../src/lib/supabase-browser', () => ({ useRealtimeWithFallback: () => {} }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const FAILED = 'This part could not load.';
const POOL = { id: 'p-1', name: 'Pool 1', standings: [] } as never;
const PARTS: [string, string, ReactNode][] = [
  ['the final ranking', '', <FinalRankingTab key="f" tournamentId="t" bracketSlots={[]} />],
  [
    'the Pool matches',
    '',
    <PoolMatchesView key="p" eventSlug="fal" tournamentSlug="l" teams={false} />,
  ],
  [
    'the overall standings',
    '',
    <StandingsView key="o" tournamentId="t" pools={[POOL]} teams={false} />,
  ],
  [
    'a Pool`s standings',
    '#standings-by-pool',
    <StandingsView key="b" tournamentId="t" pools={[POOL]} teams={false} />,
  ],
  ['the Swiss podium', '', <SwissPodiumPanel key="s" tournamentId="t" />],
  ['the Swiss rounds', '', <SwissRoundsView key="r" tournamentId="t" />],
  ['the statistics', '', <StatsTab key="a" tournamentId="t" />],
];

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  // The statistics are read when their tab is seen.
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(private seen: (entries: { isIntersecting: boolean }[]) => void) {}
      observe() {
        queueMicrotask(() => this.seen([{ isIntersecting: true }]));
      }
      disconnect() {}
    },
  );
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  window.location.hash = '';
  vi.unstubAllGlobals();
});
const settle = () => act(async () => new Promise((done) => setTimeout(done, 0)));
async function draw(part: ReactNode, hash: string, fetched: () => Promise<unknown>) {
  window.location.hash = hash;
  vi.stubGlobal('fetch', vi.fn(fetched));
  await act(async () => root.render(<I18nProvider locale="en">{part}</I18nProvider>));
  await settle();
  return container.textContent ?? '';
}

describe.each(PARTS)('%s', (_name, hash, part) => {
  it.each<[string, () => Promise<unknown>]>([
    ['there is no network', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['the server refuses', async () => new Response('{}', { status: 503 })],
  ])('says it could not load when %s', async (_why, fetched) => {
    expect(await draw(part, hash, fetched)).toContain(FAILED);
  });

  it('does not say so for an answer that holds nothing', async () => {
    const empty = { decided: false, entries: [], rows: [], columns: [], rounds: [] };
    const nothing = {
      ...empty,
      fighters: [],
      distribution: [],
      hunters: [],
      byTarget: [],
      topFighters: [],
      pools: [{ poolId: 'p-1', rows: [], matches: [] }],
    };
    expect(await draw(part, hash, async () => Response.json(nothing))).not.toContain(FAILED);
  });
});

/** What the page brings of the standings (ruling 1760): the only thing a copy has, with no network. */
const row = { rank: 1, entrantId: 'r-1', displayName: 'Marc', status: 'completed', stats: {} };
const FIRST = {
  overall: { rulesetCode: 'tf_v1', rulesetVersion: '1.0.0', columns: [], rows: [row] },
  byPool: { pools: [{ poolId: 'p-1', poolName: 'Pool 1', rows: [row] }] },
  finalRanking: {
    decided: true,
    entries: [{ place: 1, entrantId: 'r-1', fighterName: 'Marc', resultKind: 'champion' }],
  },
} as never as FirstStandings;
const BROUGHT: [string, string, ReactNode][] = [
  [
    'the overall standings',
    '',
    <StandingsView key="o" tournamentId="t" pools={[POOL]} first={FIRST} teams={false} />,
  ],
  [
    'a Pool`s standings',
    '#standings-by-pool',
    <StandingsView key="b" tournamentId="t" pools={[POOL]} first={FIRST} teams={false} />,
  ],
  [
    'the final ranking',
    '',
    <FinalRankingTab key="f" tournamentId="t" first={FIRST.finalRanking} bracketSlots={[]} />,
  ],
];
describe.each(BROUGHT)('%s the page brought', (_name, hash, part) => {
  it.each<[string, () => Promise<unknown>]>([
    ['there is no network', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['the server refuses', async () => new Response('{}', { status: 503 })],
    ['the network hangs', () => new Promise(() => undefined)],
  ])('stay on the screen when %s', async (_why, fetched) => {
    const text = await draw(part, hash, fetched);
    expect(text).toContain('Marc');
    expect(text).not.toContain(FAILED);
  });

  it('give way to what the browser reads', async () => {
    const now = { ...row, displayName: 'Ana' };
    const answer = {
      columns: [],
      rows: [now],
      pools: [{ poolId: 'p-1', rows: [now] }],
      decided: true,
      entries: [{ place: 1, entrantId: 'r-2', fighterName: 'Ana', resultKind: 'champion' }],
    };
    const text = await draw(part, hash, async () => Response.json(answer));
    expect(text).toContain('Ana');
    expect(text).not.toContain('Marc');
    // With the login, as the page's read: a draft or test Event answers its club's members only.
    for (const [, init] of vi.mocked(fetch).mock.calls) expect(init?.credentials).toBe('include');
  });
});

it.each(PARTS.filter(([name]) => name !== 'a Pool`s standings'))(
  '%s: says it is loading while its read hangs, nothing about the Tournament',
  async (_name, hash, part) => {
    const text = await draw(part, hash, () => new Promise(() => undefined));
    expect(text).toMatch(/Loading|being computed/);
    expect(text).not.toMatch(/appear|published/);
  },
);

it.each(PARTS.filter(([name]) => name !== 'a Pool`s standings'))(
  '%s: Retry asks again',
  async (_name, hash, part) => {
    await draw(part, hash, () => Promise.reject(new TypeError('Failed to fetch')));
    const asked = vi.mocked(fetch).mock.calls.length;
    await act(async () =>
      container.querySelector<HTMLButtonElement>('[role="alert"] button')!.click(),
    );
    await settle();
    expect(vi.mocked(fetch).mock.calls.length).toBe(asked * 2);
  },
);
