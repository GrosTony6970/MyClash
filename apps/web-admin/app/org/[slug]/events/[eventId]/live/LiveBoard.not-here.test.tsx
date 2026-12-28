import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import type * as Ui from '@myclash/ui';
import { mkMatch, mkRow } from '@/lib/live-board/live-board.fixtures';
import { openEventPage, type OpenedPage } from '../archived-page.fixtures';
import { nextToSwap } from './BoardRowDetail';
import { LiveBoard } from './LiveBoard';

/** "Fighter not here" on a piste's row (UX U5): two questions, nothing ticked in advance. */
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

const AT = '2026-07-21T10:00:00Z';
const reads = (status: string) => ({
  '/api/v1/events/ev1': { id: 'ev1', name: 'Open', status: 'running' },
  '/api/v1/events/ev1/live-board': {
    rows: [
      mkRow({
        currentMatch: mkMatch({
          ...{ status, scheduledAt: AT },
          startedAt: status === 'scheduled' ? null : AT,
        }),
        queue: [{ matchId: 'm2', label: 'LSW-P1-M02', scheduledAt: '2026-07-21T10:06:00Z' }],
      }),
    ],
    progress: null,
    accounts: [],
    eventSlug: 'open',
  },
  '/api/v1/matches/m1': {
    ...{ id: 'm1', lice_id: 'l1', scheduled_at: AT },
    red_registration_id: 'reg-red',
    blue_registration_id: 'reg-blue',
  },
  '/api/v1/matches/m1/summary': {
    ...{ redName: 'Ana Roux', blueName: 'Bo Lund', roundCode: 'LSW-P1-M01', tournamentId: 't1' },
  },
});
const FORFEIT = 'POST /api/v1/matches/m1/forfeit';

let page: OpenedPage;
afterEach(() => page.unmount());

const button = (label: string) =>
  [...document.querySelectorAll('button')].find((b) => b.textContent === label)!;
const press = async (el: HTMLElement) => {
  await act(async () => el.click());
  await page.settle();
};
const tick = (label: string) =>
  press([...document.querySelectorAll('label')].find((l) => l.textContent?.startsWith(label))!);

async function openRow(status: string) {
  page = await openEventPage(<LiveBoard slug="club" eventId="ev1" />, reads(status), {
    [FORFEIT]: { can_continue: true },
  });
  await press(document.querySelector<HTMLElement>('[data-testid="live-row"] button')!);
}

describe('"Fighter not here" on the Live board', () => {
  it('records the forfeit of the Fighter ticked, and only once both questions are answered', async () => {
    await openRow('scheduled');
    await press(button('Fighter not here'));
    expect(document.body.textContent).toContain('Fight this bout later');
    expect(button('Record').disabled).toBe(true);
    await tick('Bo Lund');
    expect(button('Record').disabled).toBe(true);
    await tick('Forfeit this bout');
    await press(button('Record'));
    expect(page.writes()).toEqual([FORFEIT]);
    expect(document.body.textContent).toContain('Bo Lund forfeited this bout');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('says it on the page when the forfeit is recorded and the Fighter is still in', async () => {
    await openRow('scheduled');
    await press(button('Fighter not here'));
    await tick('Bo Lund');
    await tick('Take them out of the tournament');
    // The door that takes them out refuses: the row folds with the bout, so a toast says it.
    await press(button('Record'));
    expect(page.writes()).toHaveLength(2);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.body.textContent).toContain('still in the tournament');
  });

  it('changes places with the next bout that has a time on the same day, or with none', () => {
    const at = (matchId: string, scheduledAt: string | null) => ({
      ...{ matchId, label: matchId, scheduledAt },
    });
    const none = at('none', null);
    const passed = at('passed', '2026-07-21T09:00:00Z');
    const soon = at('soon', '2026-07-21T10:06:00Z');
    const tomorrow = at('tomorrow', '2026-07-22T08:00:00Z');
    expect(nextToSwap(AT, [none, passed, soon, tomorrow])).toEqual(soon);
    expect(nextToSwap(AT, [none, tomorrow])).toBeNull();
    expect(nextToSwap(null, [soon])).toBeNull();
  });

  it('is not offered once the bout runs', async () => {
    await openRow('running');
    expect(button('Fighter not here')).toBeUndefined();
  });
});
