// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../../../src/i18n/I18nProvider';
import { useMySchedule } from '../../../../src/components/me/use-my-schedule';
import type * as Ui from '@myclash/ui';
import MySchedulePage from './page';

/** Anna opens the page at 14:00: her morning is folded, and her next bout says so (UX U39). */
vi.mock('next/navigation', () => ({
  useParams: () => ({ eventSlug: 'open-2027' }),
  usePathname: () => '/e/open-2027/my-schedule',
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchMe: vi.fn(async () => ({ ok: true, data: { type: 'claimed' } })),
}));
vi.mock('@myclash/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof Ui>()),
  useClientClock: () => ({ nowMs: Date.parse('2027-05-22T14:00:00Z'), simulated: false }),
}));
vi.mock('../../../../src/components/me/use-my-schedule', () => ({ useMySchedule: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const bout = (roundCode: string, time: string, status: string) => ({
  ...{ id: roundCode, roundCode, status, scheduledAt: `2027-05-22T${time}:00Z` },
  ...{ durationMinutes: 10, opponentName: 'Jeanne', redScore: 0, blueScore: 0, outcome: null },
  ...{ isRed: true, poolName: 'Pool A', tournamentName: 'Longsword Open', tournamentId: 't-1' },
  ...{ phase: 'pool', liceName: null },
});

it('folds the bouts that are over and marks the next one', async () => {
  vi.mocked(useMySchedule).mockReturnValue({
    state: 'shown',
    schedule: {
      ...{ personId: 'p-anna', timezone: 'UTC', refereeSlots: [], teaching: [], workshops: [] },
      matches: [
        bout('LSW-PA-M1', '09:00', 'completed'),
        bout('LSW-PA-M2', '15:00', 'scheduled'),
        bout('LSW-PA-M3', '16:00', 'scheduled'),
      ],
    },
    ...{ updatedAt: null, offline: false, loading: false },
    ...{ refresh: () => undefined, retry: () => undefined },
  } as never);
  await act(async () =>
    root.render(
      <I18nProvider locale="en">
        <MySchedulePage />
      </I18nProvider>,
    ),
  );
  const fold = container.querySelector('details')!;
  expect(fold.open).toBe(false);
  expect(fold.querySelector('summary')!.textContent).toBe('Finished (1)');
  expect(fold.textContent).toContain('LSW-PA-M1');
  const cards = [...container.querySelectorAll('a[href*="/match/"]')].map((a) => a.textContent!);
  expect(cards.filter((text) => text.includes('Next'))).toHaveLength(1);
  expect(cards.find((text) => text.includes('Next'))).toContain('LSW-PA-M2');
});
