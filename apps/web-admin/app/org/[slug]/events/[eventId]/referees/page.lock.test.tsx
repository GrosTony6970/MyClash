/**
 * Locking on the Referees page: when some referees could not be told, the board is locked all the same, and
 * the page says how many assignments were not announced and how to try again.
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

const BOARD = {
  roles: [],
  pools: [],
  unscheduledPools: [],
  candidates: [],
  missingSlots: [],
  conflicts: [],
  capacityWarnings: [],
  deadEndSlots: [],
};

const UNIT = {
  ...{ id: 'p1', name: 'Pool 1', tournamentId: 't1', tournamentName: 'Longsword' },
  ...{ liceId: null, scheduledStart: null, scheduledEnd: null, boutCount: 6 },
  ...{ members: [], roleSlots: [] },
};

let container: HTMLDivElement;
let root: Root;
let locked: boolean;
let notTold: number;
let uncheckedInstructors: string[];

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  locked = false;
  notTold = 0;
  uncheckedInstructors = [];
  apiRequest.mockImplementation(async (_base: string, path: string) => {
    if (path.endsWith('/unlock-referee-assignments')) {
      locked = false;
      return { ok: true, data: { reopened: 3 } };
    }
    if (path.endsWith('/lock-referee-assignments')) {
      locked = true;
      return { ok: true, data: { confirmed: 3, notificationsScheduled: 3 - notTold, notTold } };
    }
    if (path.endsWith('/referee-assignment-board'))
      return {
        ok: true,
        data: {
          ...{ ...BOARD, locked, uncheckedInstructors },
          unscheduledPools: uncheckedInstructors.length > 0 ? [UNIT] : [],
        },
      };
    if (path === '/api/v1/events/ev1')
      return { ok: true, data: { start_date: '2026-12-12', end_date: '2026-12-12' } };
    return { ok: true, data: path.endsWith('/pool-assignment-settings') ? {} : [] };
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  apiRequest.mockReset();
});

async function press(name: string) {
  const button = [...document.body.querySelectorAll('button')].find((b) => b.textContent === name);
  await act(async () => button!.click());
}
async function open(locale: 'en' | 'fr', tab: string) {
  await act(async () => {
    root.render(
      <I18nProvider locale={locale}>
        <ToastProvider>
          <RefereesPage />
        </ToastProvider>
      </I18nProvider>,
    );
  });
  await press(tab);
}
const said = () => container.querySelector('[role="status"]')?.textContent ?? null;

it.each([
  [
    'en',
    ['Assignments', 'Lock assignments', 'Unlock assignments'],
    'The assignments are locked, but some referees could not be told. Assignments not announced: 2. To try again, unlock, then lock.',
  ],
  [
    'fr',
    ['Affectations', 'Verrouiller les affectations', 'Déverrouiller les affectations'],
    'Les affectations sont verrouillées, mais des arbitres n’ont pas pu être prévenus. Affectations non annoncées : 2. Pour réessayer, déverrouillez, puis verrouillez.',
  ],
] as const)('says how many could not be told (%s)', async (locale, [tab, lock, unlock], words) => {
  notTold = 2;
  await open(locale, tab);
  await press(lock);
  expect(said()).toBe(words);
  await press(unlock);
  expect(said()).toBeNull();
});

it('says nothing when everybody was told', async () => {
  await open('en', 'Assignments');
  await press('Lock assignments');
  expect(said()).toBeNull();
});

/** CLAUDE.md rule 8: the checker cannot see an instructor with no MyClash profile, so the screen says so. */
it.each([
  ['nobody', [], null],
  ['two of them', ['Ines Vidal', 'Zed Lund'], 'Ines Vidal, Zed Lund'],
])('names the Workshop instructors it cannot check: %s', async (_, names, said) => {
  uncheckedInstructors = names;
  await open('en', 'Assignments');
  const note = container.querySelector('[role="note"]')?.textContent;
  if (said === null) expect(note).toBeUndefined();
  else expect(note).toContain(said);
});
