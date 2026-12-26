/**
 * A Pool's card dropped on a busy piste of the Referees page: the server refuses, the card goes back, and
 * the page says why. The reason was cleared by the read that puts the card back.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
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

const pool = (id: string, name: string, liceId: string) => ({
  id,
  name,
  tournamentId: 't1',
  tournamentName: 'Longsword',
  liceId,
  scheduledStart: '2026-12-12T09:00:00.000Z',
  scheduledEnd: '2026-12-12T10:00:00.000Z',
  kind: 'pool',
  members: [],
  boutCount: 3,
  roleSlots: [],
});
const BOARD = {
  roles: [],
  pools: [pool('p1', 'Pool 1', 'l1'), pool('p2', 'Pool 2', 'l2')],
  unscheduledPools: [],
  candidates: [],
  missingSlots: [],
  locked: false,
  conflicts: [],
  capacityWarnings: [],
  deadEndSlots: [],
};
const BUSY = {
  ok: false,
  kind: 'http',
  status: 409,
  detail: 'Piste already busy.',
  code: 'piste_busy',
  details: null,
  validationErrors: null,
};

let container: HTMLDivElement;
let root: Root;
let answer: () => Promise<unknown>;

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  answer = async () => BUSY;
  apiRequest.mockImplementation(async (_base: string, path: string) => {
    if (path.endsWith('/reschedule')) return answer();
    if (path.endsWith('/referee-assignment-board')) return { ok: true, data: BOARD };
    if (path.endsWith('/lices'))
      return {
        ok: true,
        data: [
          { id: 'l1', name: 'Piste 1' },
          { id: 'l2', name: 'Piste 2' },
        ],
      };
    if (path === '/api/v1/events/ev1')
      return {
        ok: true,
        data: { start_date: '2026-12-12', end_date: '2026-12-12', timezone: 'Europe/Paris' },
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
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  apiRequest.mockReset();
});

const fire = (target: Element, type: string) =>
  act(async () => {
    target.dispatchEvent(new Event(type, { bubbles: true, cancelable: true }));
  });
const cards = () => [...container.querySelectorAll('[draggable="true"]')];

it('takes one drop at a time: the read after the first would clear why the second was refused', async () => {
  let land = () => {};
  answer = () => new Promise((resolve) => (land = () => resolve(BUSY)));
  const [first, second] = cards();
  await fire(first!, 'dragstart');
  await fire(second!.parentElement!, 'drop');
  expect(cards()).toHaveLength(0);
  await act(async () => land());
  expect(cards()).toHaveLength(2);
});

it('says why a card dropped on a busy piste went back', async () => {
  const [first, second] = cards();
  await fire(first!, 'dragstart');
  await fire(second!.parentElement!, 'drop');

  expect(apiRequest.mock.calls.filter(([, path]) => path.endsWith('/reschedule'))).toHaveLength(1);
  expect(container.textContent).toContain('That piste is busy at that time');
});
