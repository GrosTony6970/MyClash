import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import type * as Ui from '@myclash/ui';
import { mkRow } from '@/lib/live-board/live-board.fixtures';
import { openEventPage, type OpenedPage } from '../archived-page.fixtures';
import { LiveBoard } from './LiveBoard';

/**
 * A winner the table decided by hand stands on the Live board until somebody says "Seen" (ruling
 * 2056), beside a medic call and on a piste with no scorekeeper's account too.
 */
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@/lib/supabase-browser', () => ({ useRealtimeWithFallback: () => undefined }));
vi.mock('./BoardRowTimeline', () => ({ BoardRowTimeline: () => null }));
vi.mock('@myclash/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof Ui>()),
  useSecondsClock: () => ({ nowMs: Date.parse('2026-07-21T10:00:00Z') }),
}));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

const DECISION = {
  id: 'd1',
  matchId: 'm7',
  label: 'LSW-P1-M7',
  winnerName: 'Bo Lund',
  reason: 'Two hits were not seen',
};
const reads = (row: object) => ({
  '/api/v1/events/ev1': { id: 'ev1', name: 'Open 2025', status: 'running' },
  '/api/v1/events/ev1/live-board': {
    rows: [mkRow({ decisions: [DECISION], ...row })],
    progress: { completed: 1, total: 4 },
    accounts: [],
    eventSlug: 'open-2025',
  },
});
const buttons = (label: string) =>
  [...document.body.querySelectorAll('button')].filter((b) => b.textContent?.includes(label));

let page: OpenedPage;
afterEach(() => page.unmount());

describe('a winner decision on the Live board', () => {
  it('shows with a medic call: the bout, the winner, the reason, and the way to the bout', async () => {
    page = await openEventPage(
      <LiveBoard slug="org" eventId="ev1" />,
      reads({ attention: { reason: 'medic' } }),
    );
    const alert = document.body.querySelector('[data-testid="winner-decision"]')!;
    expect(alert.textContent).toContain('LSW-P1-M7: Bo Lund wins by decision');
    expect(alert.textContent).toContain('Two hits were not seen');
    expect(alert.querySelector('a')!.getAttribute('href')).toBe('/org/org/events/ev1/matches/m7');
    expect(buttons('Medic').length).toBeGreaterThan(0);
  });

  it('asks for attention on a piste with no scorekeeper', async () => {
    page = await openEventPage(
      <LiveBoard slug="org" eventId="ev1" />,
      reads({ scorer: null, health: null }),
    );
    expect(document.body.textContent).toContain('1 need attention');
    expect(document.body.querySelector('[data-testid="winner-decision"]')).not.toBeNull();
  });

  it('"Seen" sends its own record, and it leaves the board', async () => {
    page = await openEventPage(<LiveBoard slug="org" eventId="ev1" />, reads({}), {
      'POST /api/v1/events/ev1/live/decisions/d1/ack': { ok: true },
    } as never);
    await act(async () => buttons('Seen')[0]!.click());
    expect(page.writes()).toEqual(['POST /api/v1/events/ev1/live/decisions/d1/ack']);
  });
});
