// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ScheduleView } from './ScheduleView';
import type { PersonSchedule, ScheduleMatch } from './types';

/**
 * The referee halts Anna's bout. Her Schedule tab still says it is being fought, "Paused", and the
 * badge "Next" is on the bout after it. A voided bout says so, and is never next.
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
  useClock: () => ({ nowMs: Date.parse('2027-05-22T09:05:00Z'), simulated: false }),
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

const bout = (opponentName: string, status: string, at: string) =>
  ({
    id: opponentName,
    roundCode: opponentName,
    status,
    scheduledAt: at,
    durationMinutes: 10,
    opponentName,
    isRed: true,
    poolId: 'pool-a',
    poolName: 'Pool A',
    phase: 'pool',
    phaseId: 'ph-1',
  }) as ScheduleMatch;

it('says a halted bout is paused and live, a voided one voided, and marks the one after them next', () => {
  const schedule = {
    personId: 'p-anna',
    timezone: 'UTC',
    matches: [
      bout('Halted', 'paused', '2027-05-22T09:00:00Z'),
      bout('Voided', 'voided', '2027-05-22T09:10:00Z'),
      bout('Waits', 'scheduled', '2027-05-22T09:20:00Z'),
    ],
    refereeSlots: [],
    teaching: [],
    workshops: [],
  } as unknown as PersonSchedule;
  act(() => root.render(<ScheduleView schedule={schedule} timezone="UTC" eventSlug="open" />));
  const card = (name: string) =>
    [...container.querySelectorAll('a')].find((a) => a.textContent?.includes(name))!.textContent!;

  expect(card('Halted')).toContain('status.match.paused');
  expect(card('Halted')).toContain('publicApp.me.schedule.live');
  expect(card('Voided')).toContain('status.match.voided');
  expect(card('Waits')).toContain('publicApp.me.schedule.next');
  for (const name of ['Halted', 'Voided']) {
    expect(card(name)).not.toContain('publicApp.me.schedule.upcoming');
    expect(card(name)).not.toContain('publicApp.me.schedule.next');
  }
});
