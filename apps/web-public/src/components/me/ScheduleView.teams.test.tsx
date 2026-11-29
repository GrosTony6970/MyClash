// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ScheduleView } from './ScheduleView';
import type { PersonSchedule, ScheduleMatch } from './types';

/**
 * Anna fights for Lyon Blades against Paris Sabres in Pool A, and alone against Jeanne (slice
 * 1c-2b). The team bout's card names her team before its Pool; her own bout names none. A copy
 * cached before the API sent `teamName` has none either.
 */
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@myclash/next-i18n/client', () => ({
  useI18n: () => ({ locale: 'en', t: (key: string) => key }),
}));
vi.mock('@myclash/ui', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  // Before the Event: nothing live, nothing scrolled to.
  useClock: () => ({ nowMs: Date.parse('2027-05-01T00:00:00Z'), simulated: false }),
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

const bout = (id: string, at: string, over: Partial<ScheduleMatch>): ScheduleMatch => ({
  id,
  roundCode: id,
  status: 'scheduled',
  scheduledAt: at,
  durationMinutes: 10,
  fallbackEndsAt: null,
  opponentName: null,
  redScore: 0,
  blueScore: 0,
  outcome: null,
  isRed: true,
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

describe("the Schedule tab names a member's team", () => {
  it('names her team after the Pool on a team bout, as every surface does, and no team on her own bout', () => {
    draw([
      bout('T-P1-M01', '2027-05-22T09:00:00Z', {
        opponentName: 'Paris Sabres',
        teamName: 'Lyon Blades',
      }),
      bout('L-P1-M01', '2027-05-22T10:00:00Z', { opponentName: 'Jeanne', teamName: null }),
    ]);
    expect(cardText('Paris Sabres')).toContain('Pool A · Lyon Blades');
    expect(cardText('Jeanne')).toContain('Pool A');
    expect(cardText('Jeanne')).not.toContain('Lyon');
  });

  it('shows a bout from a copy cached before the API sent the team, with no team', () => {
    const cached = bout('L-P1-M02', '2027-05-22T11:00:00Z', { opponentName: 'Léa' });
    delete cached.teamName;
    draw([cached]);
    expect(cardText('Léa')).toContain('Pool A');
  });
});
