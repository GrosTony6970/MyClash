// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ScheduleView } from './ScheduleView';
import type { PersonSchedule, ScheduleMatch } from './types';

/**
 * Anna fights for Lyon Blades, on the blue side, against Paris Fers: a series of duels that Lyon
 * won 2 duels to 1, its last duel lost 3–5 (slice 6, B10d; call 37). Her Schedule tab says "won
 * 2–1", her side first, never the last duel's points. Her own best-of-3 against Jeanne prints its
 * last round's points, as before (the anti-goal), though it has round wins too.
 */
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@myclash/next-i18n/client', () => ({
  useI18n: () => ({
    locale: 'en',
    // The result's two figures, as `a`–`b`: the viewer's first.
    t: (key: string, vars?: Record<string, string>) => (vars ? `${key} ${vars.a}–${vars.b}` : key),
  }),
}));
vi.mock('@myclash/ui', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useClock: () => ({ nowMs: Date.parse('2027-05-23T00:00:00Z'), simulated: false }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
Element.prototype.scrollIntoView = () => {};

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

const done = (id: string, at: string, over: Partial<ScheduleMatch>): ScheduleMatch => ({
  id,
  roundCode: id,
  status: 'completed',
  scheduledAt: at,
  durationMinutes: 10,
  fallbackEndsAt: null,
  opponentName: null,
  redScore: 5,
  blueScore: 3,
  outcome: 'win',
  isRed: false,
  sideColors: { red: 'red', blue: 'blue' },
  poolId: 'pool-a',
  poolName: 'Pool A',
  tournamentName: 'Team Open',
  tournamentId: 't-1',
  phase: 'pool',
  phaseId: 'ph-1',
  liceName: 'Lice 1',
  ...over,
});

function draw(matches: ScheduleMatch[]) {
  const schedule: PersonSchedule = {
    personId: 'p-anna',
    timezone: 'UTC',
    matches,
    refereeSlots: [],
    teaching: [],
    workshops: [],
  };
  act(() => root.render(<ScheduleView schedule={schedule} timezone="UTC" eventSlug="open-2027" />));
}

const cardText = (opponent: string) =>
  [...container.querySelectorAll('a')].find((a) => a.textContent?.includes(opponent))
    ?.textContent ?? '';

describe('the Schedule tab prints a duel bout’s duels won', () => {
  it('her team won 2 duels to 1 on the blue side: "won 2–1", never the last duel’s 5–3', () => {
    draw([
      done('T-P1-M01', '2027-05-22T09:00:00Z', {
        opponentName: 'Paris Fers',
        teamName: 'Lyon Blades',
        redRoundWins: 1,
        blueRoundWins: 2,
        duels: true,
      }),
    ]);
    expect(cardText('Paris Fers')).toContain('publicApp.me.schedule.won 2–1');
  });

  it('her own best-of-3 prints its last round’s points, her side first (the anti-goal)', () => {
    draw([
      done('L-P1-M01', '2027-05-22T10:00:00Z', {
        opponentName: 'Jeanne',
        isRed: true,
        redRoundWins: 2,
        blueRoundWins: 1,
        duels: false,
      }),
    ]);
    expect(cardText('Jeanne')).toContain('publicApp.me.schedule.won 5–3');
  });

  it('a copy cached before the API sent the flag prints its scores', () => {
    draw([done('L-P1-M02', '2027-05-22T11:00:00Z', { opponentName: 'Léa', isRed: true })]);
    expect(cardText('Léa')).toContain('publicApp.me.schedule.won 5–3');
  });
});
