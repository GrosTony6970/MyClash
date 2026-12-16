// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTranslator, messages } from '@myclash/i18n';
import { ScheduleView } from './ScheduleView';
import type { PersonSchedule, ScheduleMatch } from './types';

/**
 * Anna fights in Pool 7, round 2's Lower Pool (S2 part 3, Task 14). Her bout's card and her
 * group's header name the Pool's level, in English and in French; the Pool's name is stored data.
 */
const LOCALE = vi.hoisted(() => ({ current: 'en' as 'en' | 'fr' }));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@myclash/next-i18n/client', () => ({
  useI18n: () => ({ locale: LOCALE.current, t: createTranslator(messages[LOCALE.current]) }),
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

const bout = (over: Partial<ScheduleMatch>): ScheduleMatch => ({
  id: 'L-P7-M01',
  roundCode: 'L-P7-M01',
  status: 'scheduled',
  scheduledAt: '2027-05-22T09:00:00Z',
  durationMinutes: 10,
  fallbackEndsAt: null,
  opponentName: 'Jeanne',
  redScore: 0,
  blueScore: 0,
  outcome: null,
  isRed: true,
  sideColors: { red: 'red', blue: 'blue' },
  poolId: 'pool-7',
  poolRound: 2,
  poolName: 'Pool 7',
  tournamentName: 'Open',
  tournamentId: 't-1',
  phase: 'pool',
  phaseId: 'ph-2',
  liceName: 'Lice 1',
  ...over,
});

function draw(match: ScheduleMatch) {
  const schedule: PersonSchedule = {
    personId: 'p-anna',
    timezone: 'UTC',
    matches: [match],
    refereeSlots: [],
    teaching: [],
    workshops: [],
  };
  act(() => root.render(<ScheduleView schedule={schedule} timezone="UTC" eventSlug="open-2027" />));
}

const card = () =>
  [...container.querySelectorAll('a')].find((a) => a.textContent?.includes('Jeanne'))
    ?.textContent ?? '';

describe("a Fighter's schedule in a round with levels", () => {
  it.each([
    ['en', 'Pool 7 · Lower'],
    ['fr', 'Pool 7 · Niveau inférieur'],
  ] as const)('names the level of her Pool (%s)', (locale, named) => {
    LOCALE.current = locale;
    draw(bout({ poolTier: 'lower' }));
    expect(card()).toContain(named);
    // The group's header names it too, outside the card.
    expect(container.textContent?.split(named).length).toBe(3);
  });

  it('a Pool with no level, or a copy cached before the levels, keeps its name', () => {
    LOCALE.current = 'en';
    draw(bout({}));
    expect(card()).toContain('Pool 7');
    expect(container.textContent).not.toContain('Lower');
  });
});
