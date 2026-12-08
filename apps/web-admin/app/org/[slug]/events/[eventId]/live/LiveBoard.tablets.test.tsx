import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import type * as Ui from '@myclash/ui';
import { mkMatch, mkRow } from '@/lib/live-board/live-board.fixtures';
import { openEventPage, type OpenedPage } from '../archived-page.fixtures';
import { LiveBoard } from './LiveBoard';

/**
 * Two tablets on one piste (ruling 953). Two volunteers opened the pad for the
 * same piste and both scored its bout; nothing told the organiser. The board
 * now says so on the piste's row, and blocks nothing.
 */
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
/** The realtime channel's handler, kept so a test can land a raw `matches` row. */
const channel: { onEvent?: (payload: { new: Record<string, unknown> | null }) => void } = {};
vi.mock('@/lib/supabase-browser', () => ({
  useRealtimeWithFallback: (options: {
    onEvent: (payload: { new: Record<string, unknown> | null }) => void;
  }) => {
    channel.onEvent = options.onEvent;
  },
}));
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

const piste = (id: string, name: string, tablets: number) =>
  mkRow({
    lice: {
      id,
      name,
      sortOrder: 0,
      locationLabel: null,
      colorHex: null,
      venue: null,
      area: null,
    },
    tablets,
  });

const board = (rows: object[]) => ({
  '/api/v1/events/ev1': { id: 'ev1', name: 'Open 2025', status: 'running' },
  '/api/v1/events/ev1/live-board': {
    rows,
    progress: { completed: 0, total: 2 },
    accounts: [],
    eventSlug: 'open-2025',
  },
});

const warningsOf = (lice: string) =>
  [...document.body.querySelectorAll(`[data-lice-name="${lice}"]`)].flatMap((row) => [
    ...row.querySelectorAll('[data-testid="tablets-warning"]'),
  ]);

let page: OpenedPage;
afterEach(() => page.unmount());

describe('a piste two tablets score', () => {
  it('says so on its row, and nothing on a piste with one tablet', async () => {
    page = await openEventPage(
      <LiveBoard slug="org" eventId="ev1" />,
      board([piste('L1', 'Piste 1', 2), piste('L2', 'Piste 2', 1)]),
    );

    const warnings = warningsOf('Piste 1');
    expect(warnings.length).toBeGreaterThan(0);
    for (const w of warnings) expect(w.getAttribute('aria-label')).toBe('2 tablets on this piste');
    expect(warningsOf('Piste 2')).toEqual([]);
  });
});

/**
 * The realtime overlay reads the raw `matches` row by its column names (slice 6 plan, B10c review
 * minor 1; B11a review minor 2). The board read Lyon Blades and Paris Rapiers at 5–3 in duel 1 of
 * 3. Lyon took duel 1, Paris duel 2, and the row that lands is duel 3's at 0–0 (the board missed
 * the row between). The row brings the scores, both sides' duels won and the duel: the line shows
 * the new duel's points and the pill moves to "Duel 3 of 3 · 1–1" before the next poll. Each of the
 * three columns moves, so a misnamed one stays at the prior value and fails.
 */
describe('a raw row lands on a duel bout', () => {
  it('moves its points, its duels won and its duel', async () => {
    const duelBout = mkMatch({
      id: 'M1',
      redFighterName: 'Lyon Blades',
      blueFighterName: 'Paris Rapiers',
      redScore: 5,
      blueScore: 3,
      redRoundWins: 0,
      blueRoundWins: 0,
      duels: true,
      currentRound: 1,
      duelCount: 3,
    });
    page = await openEventPage(
      <LiveBoard slug="org" eventId="ev1" />,
      board([mkRow({ currentMatch: duelBout })]),
    );
    const line = () => document.body.querySelector('[data-testid="live-row"] a[href$="/M1"]');
    expect(line()?.textContent).toContain('Lyon Blades 5–3 ');

    await act(async () =>
      channel.onEvent?.({
        new: {
          id: 'M1',
          status: 'running',
          red_score: 0,
          blue_score: 0,
          red_round_wins: 1,
          blue_round_wins: 1,
          current_round: 3,
        },
      }),
    );

    expect(line()?.textContent).toContain('Lyon Blades 0–0 ');
    expect(line()?.querySelector('[data-testid="duel-pill"]')?.textContent).toBe(
      'Duel 3 of 3 · 1–1',
    );
  });
});
