import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import type * as Ui from '@myclash/ui';
import { mkRow } from '@/lib/live-board/live-board.fixtures';
import { openEventPage, type OpenedPage } from '../archived-page.fixtures';
import { LiveBoard } from './LiveBoard';

/** "Change a referee" on a piste's row: the crew of the bout's Pool, and who is free (UX U4). */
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

const zoe = {
  ...{ userId: null, personId: 'zoe', displayName: 'Zoé Lund', clubLabel: null, boutsThatDay: 2 },
  qualifications: [{ role: 'arbitre_declarant', rating: 4 }],
};
const holder = { personId: 'bob', displayName: 'Bob Roy', role: 'arbitre_declarant', bouts: 6 };
const unit = (id: string, name: string) => ({
  ...{ id, name, tournamentId: 't1', tournamentName: 'Longsword', liceId: 'l1', kind: 'pool' },
  ...{ scheduledStart: null, scheduledEnd: null, members: [], boutCount: 6 },
  roleSlots: [
    {
      ...{ slotIndex: 1, displayName: null, role: 'arbitre_declarant', assignment: null },
      ...{ allowedSkillIds: ['arbitre_declarant'], holders: [holder], boutsHeld: 6 },
      missingReasons: [],
      candidates: { recommended: [zoe], warning: [], blocked: [] },
    },
  ],
});
const BOARD = {
  pools: [unit('pool-9', 'Pool 9'), unit('pool-1', 'Pool 1')],
  unscheduledPools: [],
  timeZone: 'Europe/Paris',
  candidates: [],
  locked: true,
  uncheckedInstructors: ['Ines Vidal'],
};
const ASSIGN = 'POST /api/v1/events/ev1/referee-assignments';

let page: OpenedPage;
afterEach(() => page.unmount());
const button = (label: string) =>
  [...document.querySelectorAll('button')].find((b) => b.textContent === label)!;
const press = async (el: HTMLElement) => {
  await act(async () => el.click());
  await page.settle();
};

describe('"Change a referee" on the Live board', () => {
  it('replaces a referee of the bout’s Pool through the lock, in one press', async () => {
    page = await openEventPage(
      <LiveBoard slug="club" eventId="ev1" />,
      {
        '/api/v1/events/ev1': { id: 'ev1', name: 'Open', status: 'running' },
        '/api/v1/events/ev1/live-board': {
          ...{ rows: [mkRow({})], progress: null, accounts: [], eventSlug: 'open' },
        },
        '/api/v1/matches/m1': { id: 'm1', pool_id: 'pool-1' },
        '/api/v1/events/ev1/lices': [],
        '/api/v1/events/ev1/referee-skills': [],
        '/api/v1/events/ev1/referee-assignment-board': BOARD,
      },
      { [ASSIGN]: { ...BOARD, notTold: 1 } },
    );
    await press(document.querySelector<HTMLElement>('[data-testid="live-row"] button')!);
    await press(button('Change a referee'));
    expect(document.body.textContent).toContain('Referees · Pool 1');
    expect(document.body.textContent).toContain('Bob Roy');
    // Rule 8: nobody can check an instructor with no profile, and this window picks a referee.
    expect(document.body.textContent).toContain('Ines Vidal');
    expect(document.body.textContent).toContain('Your change goes through the lock');
    await press(button('Replace'));
    expect(document.body.textContent).toContain('Zoé Lund');
    await press(button('Pick'));
    // One request, so a tab closed in the middle never leaves the whole Event unlocked.
    expect(page.writes()).toEqual([ASSIGN]);
    const sent = vi.mocked(apiRequest).mock.calls.find(([, , init]) => init?.method === 'POST');
    expect(sent?.[2]?.body).toMatchObject({ throughLock: true, personId: 'zoe' });
    expect(document.body.textContent).toContain('1 referee(s) could not be told');
  });
});
