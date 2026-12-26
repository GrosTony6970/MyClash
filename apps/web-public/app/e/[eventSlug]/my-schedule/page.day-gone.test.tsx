// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../../../src/i18n/I18nProvider';
import type { ScheduleMatch } from '../../../../src/components/me/types';
import { useMySchedule } from '../../../../src/components/me/use-my-schedule';
import MySchedulePage from './page';

/**
 * Anna taps Sunday. The organiser moves her Sunday bout to Saturday, and the page reads again: Sunday's
 * chip is gone, and the page stayed on "nothing on this day" with no chip to leave it.
 */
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

const bout = (roundCode: string, scheduledAt: string): ScheduleMatch => ({
  id: roundCode,
  roundCode,
  status: 'scheduled',
  scheduledAt,
  durationMinutes: 10,
  opponentName: 'Jeanne',
  redScore: 0,
  blueScore: 0,
  outcome: null,
  isRed: true,
  poolName: 'Pool A',
  tournamentName: 'Longsword Open',
  tournamentId: 't-1',
  phase: 'pool',
  liceName: null,
});

async function read(matches: ScheduleMatch[]) {
  vi.mocked(useMySchedule).mockReturnValue({
    state: 'shown',
    schedule: {
      personId: 'p-anna',
      timezone: 'UTC',
      matches,
      refereeSlots: [],
      teaching: [],
      workshops: [],
    },
    updatedAt: null,
    offline: false,
    loading: false,
    refresh: () => undefined,
    retry: () => undefined,
  } as never);
  await act(async () =>
    root.render(
      <I18nProvider locale="en">
        <MySchedulePage />
      </I18nProvider>,
    ),
  );
}

it('shows every day again when the day picked has nothing left', async () => {
  const saturday = bout('LSW-PA-M1', '2027-05-22T09:00:00Z');
  await read([saturday, bout('LSW-PA-M2', '2027-05-23T09:00:00Z')]);
  const sunday = [...container.querySelectorAll('button')].find((b) =>
    b.textContent?.startsWith('Sun'),
  )!;
  await act(async () => sunday.click());
  expect(container.textContent).not.toContain('LSW-PA-M1');

  await read([saturday, bout('LSW-PA-M2', '2027-05-22T10:00:00Z')]);
  expect(container.textContent).toContain('LSW-PA-M1');
  expect(container.textContent).toContain('LSW-PA-M2');
});
