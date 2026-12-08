import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { DEFAULT_MATCH_FORMAT_CONFIG, type MatchFormatConfig } from '@myclash/types';
import { openEventPage, type OpenedPage } from '../../archived-page.fixtures';
import { BOUT, SUMMARY, boutReads } from './page.fixtures';
import MatchDetailPage from './page';

/**
 * The organiser's bout page by call 44 (slice 6 plan, B10c; call 30, correction 24): its board and
 * its tally ask the bout's one plan (`boutPlanOf`), from the summary's copy of the rules, its phase
 * and its label. Lyon Blades lead Paris Rapiers 1 duel to 0 and fight duel 2 at 3–2: the board
 * shows the running duel's points and the duel pill. A finished duel bout shows its duels won. A
 * best-of-3 keeps "Best of 3 · round 2" (the anti-goal). A Final reads the finals' count, never the
 * bracket's.
 */
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'org', eventId: 'ev1', matchId: 'm1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/org/org/events/ev1/matches/m1',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

/** Duels per phase: the Pools fight every one, the bracket 4 and the finals 3. */
const duels = (pool: number, bracket = 4, finals = 3): MatchFormatConfig => ({
  ...DEFAULT_MATCH_FORMAT_CONFIG,
  teamDuels: {
    pool: { count: pool, fightAll: true },
    bracket: { count: bracket, fightAll: false },
    finals: { count: finals, fightAll: false },
  },
});

const RUNNING = { ...BOUT, status: 'running', red_score: 3, blue_score: 2, locked_at: null };
const DUEL_SUMMARY = {
  ...SUMMARY,
  status: 'running',
  redName: 'Lyon Blades',
  blueName: 'Paris Rapiers',
  matchFormat: duels(3),
  bestOf: 3,
  currentRound: 2,
  redRoundWins: 1,
  blueRoundWins: 0,
};
const FINAL = {
  ...DUEL_SUMMARY,
  matchLabel: 'Final',
  phaseType: 'single_elim',
  matchFormat: duels(3),
};
const RUNNING_EVENT = { '/api/v1/events/ev1': { id: 'ev1', name: 'Open 2025', status: 'running' } };

let page: OpenedPage;
afterEach(() => page.unmount());

/** The page drawn from these reads: its board's two numbers and its duel pill. */
async function open(bout: object, summary: object) {
  const reads = {
    ...RUNNING_EVENT,
    ...boutReads(bout, null),
    '/api/v1/matches/m1/summary': summary,
  };
  page = await openEventPage(<MatchDetailPage />, reads);
  const board = document.body.querySelector('p.text-3xl')?.textContent ?? '';
  const pill = document.body.querySelector('[data-testid="duel-pill"]')?.textContent ?? null;
  return { board, pill, text: document.body.textContent ?? '' };
}

describe("the organiser's bout page of a duel bout", () => {
  it('a running duel bout: the duel’s points, the pill', async () => {
    const shown = await open(RUNNING, DUEL_SUMMARY);
    expect(shown.board).toBe('3–2');
    expect(shown.pill).toBe('Duel 2 of 3 · 1–0');
  });

  it('a finished duel bout: its duels won, no pill', async () => {
    const done = { ...DUEL_SUMMARY, status: 'completed', currentRound: 3, redRoundWins: 2 };
    const shown = await open({ ...RUNNING, status: 'completed' }, done);
    expect(shown.board).toBe('2–0');
    expect(shown.pill).toBeNull();
  });

  it('a bout of one duel still has its tally', async () => {
    const one = { ...DUEL_SUMMARY, matchFormat: duels(1), bestOf: 1, currentRound: 1 };
    const shown = await open(RUNNING, { ...one, redRoundWins: 0 });
    expect(shown.pill).toBe('Duel 1 of 1 · 0–0');
  });

  it('a Final reads the finals’ count, never the bracket’s', async () => {
    expect((await open(RUNNING, FINAL)).pill).toBe('Duel 2 of 3 · 1–0');
  });

  it('a Final past its count is in its extra duel', async () => {
    const extra = { ...FINAL, currentRound: 4, redRoundWins: 1, blueRoundWins: 1 };
    expect((await open(RUNNING, extra)).pill).toBe('Extra duel · 1–1');
  });
});

describe("the organiser's bout page of a best-of bout (the anti-goal)", () => {
  it('keeps its score and its "best of" line, with no pill', async () => {
    const bestOf = { ...DUEL_SUMMARY, matchFormat: DEFAULT_MATCH_FORMAT_CONFIG };
    const shown = await open(RUNNING, bestOf);
    expect(shown.board).toBe('3–2');
    expect(shown.pill).toBeNull();
    expect(shown.text).toContain('Best of 3');
  });
});
