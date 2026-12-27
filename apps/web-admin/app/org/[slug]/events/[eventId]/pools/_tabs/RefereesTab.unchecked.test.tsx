import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/I18nProvider';
import { RefereesTab } from './RefereesTab';

/**
 * Ben has no MyClash profile and fights in Pool A: rule 8 cannot keep him from refereeing his own
 * bout, so the tab that assigns the referees says so. The page says it above the tabs for a team
 * Tournament only, and the tab's cards were quiet for both.
 */
const POOL = {
  id: 'pool-a',
  kind: 'pool',
  name: 'Pool A',
  tournamentId: 't1',
  tournamentName: 'Longsword',
  poolRound: 1,
  liceId: null,
  scheduledStart: null,
  scheduledEnd: null,
  uncheckedFighters: true,
  boutCount: 1,
  members: [{ sideId: 'ben', registrationId: 'ben', personName: 'Ben Test', clubLabel: null }],
  matches: [],
  roleSlots: [],
};
vi.mock('../../referees/_components/useAssignmentBoard', () => ({
  useAssignmentBoard: () => ({
    board: { locked: false },
    allBoardPools: [POOL],
    loading: false,
    busy: false,
    error: null,
    note: null,
    skillNameById: new Map(),
    skillColorById: new Map(),
    liceNameById: new Map(),
    manualAssign: vi.fn(),
    unassign: vi.fn(),
  }),
}));
vi.mock('./_components/PoolTimelineGrid', () => ({ PoolTimelineGrid: () => null }));
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@myclash/api-client', () => ({ apiRequest: vi.fn(async () => ({ ok: false })) }));

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

it.each([
  ['says it on the Pool when the page does not', false, 1],
  ['leaves it to the page that says it above the tabs', true, 0],
])('%s', async (_, uncheckedSaidAbove, notes) => {
  await act(async () => {
    root.render(
      <I18nProvider locale="en">
        <RefereesTab
          eventId="ev1"
          tournamentId="t1"
          isReadOnly={false}
          uncheckedSaidAbove={uncheckedSaidAbove}
        />
      </I18nProvider>,
    );
  });

  expect(container.textContent).toContain('Pool A');
  expect(container.querySelectorAll('[role="note"]')).toHaveLength(notes);
});
