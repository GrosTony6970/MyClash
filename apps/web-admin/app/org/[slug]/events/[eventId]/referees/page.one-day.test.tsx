/**
 * The Assignments tab on the day of the Event. It opens on today; a Pool with no time is in "All days"
 * only, and an Event of one day has no day chips to go there.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/I18nProvider';
import { ToastProvider } from '@myclash/ui';
import RefereesPage from './page';

const { apiRequest } = vi.hoisted(() => ({ apiRequest: vi.fn() }));
vi.mock('@myclash/api-client', async (original) => ({
  ...(await original<object>()),
  apiRequest,
}));
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'lyon', eventId: 'ev1' }),
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
}));
vi.mock('../_hooks/useEventStatus', () => ({ useEventStatus: () => ({ isReadOnly: false }) }));
vi.mock('@/components/Crumbs', () => ({ OrgCrumb: () => null, EventCrumb: () => null }));

const pool = (id: string, name: string, start: string | null) => ({
  id,
  name,
  tournamentId: 't1',
  tournamentName: 'Longsword',
  liceId: start && 'l1',
  scheduledStart: start,
  scheduledEnd: start,
  kind: 'pool',
  members: [],
  boutCount: 3,
  roleSlots: [],
});
const BOARD = {
  roles: [],
  pools: [
    pool('p1', 'Pool Today', '2026-12-12T09:00:00.000Z'),
    pool('p2', 'Pool Tomorrow', '2026-12-13T09:00:00.000Z'),
  ],
  unscheduledPools: [pool('p3', 'Pool Untimed', null)],
  candidates: [],
  missingSlots: [],
  locked: false,
  conflicts: [],
  capacityWarnings: [],
  deadEndSlots: [],
};
let container: HTMLDivElement;
let root: Root;

async function open(board: unknown, endDate: string) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-12T08:00:00.000Z') });
  apiRequest.mockImplementation(async (_base: string, path: string) => {
    if (path.endsWith('/referee-assignment-board')) return { ok: true, data: board };
    if (path.endsWith('/lices'))
      return {
        ok: true,
        data: [{ id: 'l1', name: 'Piste 1' }],
      };
    if (path === '/api/v1/events/ev1')
      return {
        ok: true,
        data: { start_date: '2026-12-12', end_date: endDate, timezone: 'Europe/Paris' },
      };
    return { ok: true, data: path.endsWith('/pool-assignment-settings') ? {} : [] };
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      <I18nProvider locale="en">
        <ToastProvider>
          <RefereesPage />
        </ToastProvider>
      </I18nProvider>,
    );
  });
  const tab = [...document.body.querySelectorAll('button')].find(
    (b) => b.textContent === 'Assignments',
  )!;
  await act(async () => tab.click());
}
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  apiRequest.mockReset();
  vi.useRealTimers();
});

it('shows the Pools with no time of a one-day Event', async () => {
  await open({ ...BOARD, pools: BOARD.pools.slice(0, 1) }, '2026-12-12');
  expect(container.textContent).toContain('Pool Today');
  expect(container.textContent).toContain('Pool Untimed');
});

it('opens a two-day Event on today, with "All days" one press away', async () => {
  await open(BOARD, '2026-12-13');
  expect(container.textContent).toContain('Pool Today');
  expect(container.textContent).not.toContain('Pool Tomorrow');
  const all = [...container.querySelectorAll('button')].find((b) => b.textContent === 'All days')!;
  await act(async () => all.click());
  expect(container.textContent).toContain('Pool Untimed');
});
