import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import type * as Ui from '@myclash/ui';
import { agoIso, mkMatch, mkRow, NOW } from '@/lib/live-board/live-board.fixtures';
import { openEventPage, type OpenedPage } from '../archived-page.fixtures';
import { HallToday } from './HallToday';

/** Saturday, 10:00: the overview of the running Event says how the hall goes (UX U14). */
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'club', eventId: 'ev1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@myclash/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof Ui>()),
  useSecondsClock: () => ({ nowMs: NOW, serverNowMs: NOW }),
}));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

let page: OpenedPage;
afterEach(() => page.unmount());
const links = () =>
  [...document.querySelectorAll('section a')].map((a) => [a.textContent, a.getAttribute('href')]);

describe('the hall on the overview', () => {
  const late = mkMatch({ status: 'scheduled', startedAt: null, scheduledAt: agoIso(720, NOW) });
  const reads = {
    '/api/v1/events/ev1': { id: 'ev1', name: 'Open', status: 'running' },
    '/api/v1/events/ev1/live-board': {
      rows: [mkRow({ currentMatch: late })],
      progress: { completed: 80, total: 120 },
      ...{ accounts: [], eventSlug: 'open' },
    },
  };

  it('says what is late and what is done, and leads to Live and to the cards to decide', async () => {
    page = await openEventPage(<HallToday slug="club" eventId="ev1" reviews={2} />, reads);
    expect(document.body.textContent).toContain('1 behind');
    expect(document.body.textContent).toContain('80');
    expect(links()).toEqual([
      ['Disqualifications to decide: 2', '/org/club/events/ev1/penalties'],
      ['Start of day', '/org/club/events/ev1/day'],
      ['Open Live', '/org/club/events/ev1/live'],
    ]);
  });

  it('keeps the way in when the board cannot be read, and names no card when there is none', async () => {
    page = await openEventPage(<HallToday slug="club" eventId="ev1" reviews={0} />, {
      '/api/v1/events/ev1': reads['/api/v1/events/ev1'],
    });
    expect(links().map(([label]) => label)).toEqual(['Start of day', 'Open Live']);
    expect(document.querySelector('section [role="alert"]')?.textContent).toContain(
      'Could not load the board.',
    );
  });
});
