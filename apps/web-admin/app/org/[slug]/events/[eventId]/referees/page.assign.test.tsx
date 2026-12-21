/**
 * The Referees page's own Assign: what the picker chose reaches the server whole. The Pools, Swiss and
 * bracket tabs send theirs through `useAssignmentBoard`; this page has its own copy of the send.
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

const START = '2026-12-12T09:00:00.000Z';
const candidate = {
  personId: 'gp-zoe',
  userId: null,
  displayName: 'Zoé Petit',
  clubLabel: null,
  qualifications: [{ role: 'assessor', rating: null }],
  boutsThatDay: null,
};
const place = (slotIndex: number, held: Array<{ personId: string; displayName: string }>) => ({
  slotIndex,
  displayName: null,
  allowedSkillIds: ['assessor'],
  role: 'assessor',
  assignment: held[0]
    ? { id: `d-${slotIndex}`, userId: null, status: 'assigned', autoAssigned: false, ...held[0] }
    : null,
  holders: held.map((holder) => ({ ...holder, bouts: 2 })),
  boutsHeld: held.length > 0 ? 2 : 0,
  missingReasons: [],
  candidates: { recommended: [candidate], warning: [], blocked: [] },
});
const POOL = {
  id: 'pool-3',
  name: 'Pool 3',
  tournamentId: 't1',
  tournamentName: 'Longsword',
  liceId: null,
  scheduledStart: START,
  scheduledEnd: '2026-12-12T10:00:00.000Z',
  kind: 'pool',
  members: [],
  boutCount: 3,
  roleSlots: [
    place(1, [{ personId: 'gp-anna', displayName: 'Anna Roux' }]),
    {
      ...place(2, [{ personId: 'gp-leo', displayName: 'Léo Blanc' }]),
      emptyBouts: { count: 1, candidates: { recommended: [candidate], warning: [], blocked: [] } },
    },
  ],
};
const BOARD = {
  roles: ['assessor'],
  pools: [POOL],
  unscheduledPools: [],
  candidates: [candidate],
  missingSlots: [],
  locked: false,
  conflicts: [],
  capacityWarnings: [],
  deadEndSlots: [],
};

let container: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  apiRequest.mockImplementation(async (_base: string, path: string) => {
    if (path.endsWith('/referee-assignment-board') || path.endsWith('/referee-assignments'))
      return { ok: true, data: BOARD };
    if (path === '/api/v1/events/ev1')
      return {
        ok: true,
        data: { start_date: '2026-12-12', end_date: '2026-12-12', timezone: 'Europe/Paris' },
      };
    if (path.endsWith('/pool-assignment-settings')) return { ok: true, data: {} };
    return { ok: true, data: [] };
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
  await press('Assignments');
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  apiRequest.mockReset();
});

const buttons = (name: string) =>
  [...document.body.querySelectorAll('button')].filter((b) => b.textContent === name);
async function press(name: string, at = 0) {
  await act(async () => buttons(name)[at]!.click());
}
async function choose(label: string) {
  const option = [...document.body.querySelectorAll('label')].find((l) =>
    l.textContent?.startsWith(label),
  );
  await act(async () => option!.querySelector('input')!.click());
}
const sent = () =>
  apiRequest.mock.calls.find(
    ([, path, init]) =>
      String(path).endsWith('/referee-assignments') &&
      (init as { method?: string } | undefined)?.method === 'POST',
  )?.[2] as { body: unknown };

it('one of two assessors: the place and whom she replaces reach the server', async () => {
  // The second place, Léo's: held on two of the three bouts, so it may be assigned again.
  await press('Assign', 1);
  await choose('The whole Pool');
  await press('Pick');
  expect(sent().body).toEqual({
    poolId: 'pool-3',
    slotIndex: 2,
    role: 'assessor',
    personId: 'gp-zoe',
    replaces: ['gp-leo'],
  });
});

it('only the empty bout: the choice reaches the server, and nobody is replaced', async () => {
  await press('Assign', 1);
  await choose('The empty bout');
  await press('Pick');
  expect(sent().body).toEqual({
    poolId: 'pool-3',
    slotIndex: 2,
    role: 'assessor',
    personId: 'gp-zoe',
    onlyEmptyBouts: true,
  });
});
