// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// Relative: this app's tsconfig leaves test files out, and Vite applies its `@/` to the files it holds.
import { I18nProvider } from '../../../../src/i18n/I18nProvider';
import type { PersonSchedule, ScheduleMatch } from '../../../../src/components/me/types';
import { useMySchedule } from '../../../../src/components/me/use-my-schedule';
import MySchedulePage from './page';

/**
 * Anna's own schedule at an Event (slice 6, B10d; call 37). Lyon Blades, her team, on the red
 * side, beat Paris Fers 2 duels to 1, its last duel lost 3–5: the finished bout prints "2–1",
 * never the last duel's points. Her own best-of-3 prints its last round's points, as before (the
 * anti-goal), though it has round wins too.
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

const done = (id: string, over: Partial<ScheduleMatch>): ScheduleMatch => ({
  id,
  roundCode: id,
  status: 'completed',
  scheduledAt: '2027-05-22T09:00:00Z',
  durationMinutes: 10,
  opponentName: 'Paris Fers',
  redScore: 3,
  blueScore: 5,
  outcome: 'win',
  isRed: true,
  poolName: 'Pool A',
  tournamentName: 'Team Open',
  tournamentId: 't-1',
  phase: 'pool',
  liceName: null,
  ...over,
});

async function show(matches: ScheduleMatch[]) {
  const schedule: PersonSchedule = {
    personId: 'p-anna',
    timezone: 'UTC',
    matches,
    refereeSlots: [],
    teaching: [],
    workshops: [],
  };
  vi.mocked(useMySchedule).mockReturnValue({
    state: 'shown',
    schedule,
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

const figures = () =>
  [...container.querySelectorAll('span.font-mono')].map((line) => line.textContent);

describe('my schedule prints a finished duel bout’s duels won', () => {
  it('her team won 2 duels to 1: "2–1", never the last duel’s 3–5', async () => {
    await show([
      done('T-P1-M01', {
        teamName: 'Lyon Blades',
        redRoundWins: 2,
        blueRoundWins: 1,
        duels: true,
      }),
    ]);
    expect(figures()).toEqual(['2–1']);
  });

  it('her own best-of-3 prints its last round’s points (the anti-goal)', async () => {
    await show([
      done('L-P1-M01', { opponentName: 'Jeanne', redRoundWins: 2, blueRoundWins: 1, duels: false }),
    ]);
    expect(figures()).toEqual(['3–5']);
  });
});
