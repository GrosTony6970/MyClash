// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ScheduleRead } from './read-my-schedule';
import { forgetSchedules } from './schedule-copy';
import { useMySchedule } from './use-my-schedule';

/**
 * An open schedule on a phone whose person leaves: her schedule leaves the screen, and the page goes on
 * reading. It once kept her schedule for good, and took no answer any more.
 */
const next = vi.hoisted(() => ({ answer: null as unknown }));
vi.mock('./read-my-schedule', () => ({ readMySchedule: async () => next.answer }));
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'https://api.test' }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const of = (name: string): ScheduleRead<string> => ({ kind: 'data', data: name });
let shown: Array<string | null>;
let root: Root;
function Page() {
  const mine = useMySchedule<string>('fal');
  shown.push(mine.schedule ?? mine.state);
  return null;
}
beforeEach(async () => {
  vi.useFakeTimers();
  shown = [];
  next.answer = of('Anna');
  root = createRoot(document.createElement('div'));
  await act(async () => root.render(<Page />));
  expect(shown.at(-1)).toBe('Anna');
});
afterEach(() => {
  act(() => root.unmount());
  localStorage.clear();
  vi.useRealTimers();
});
const inAnotherTab = () => {
  localStorage.clear();
  localStorage.setItem('myclash:departed', 'in another tab');
  window.dispatchEvent(new StorageEvent('storage', { key: 'myclash:departed' }));
};

it.each([
  ['in another tab', inAnotherTab],
  ['in this one', () => forgetSchedules()],
  [
    'while the page was put away',
    () => {
      localStorage.setItem('myclash:departed', 'meanwhile');
      window.dispatchEvent(new Event('pageshow'));
    },
  ],
])(
  'she leaves %s: her schedule goes at once, then the next person`s is read',
  async (_w, leave) => {
    next.answer = { kind: 'signedOut' };
    await act(async () => leave());
    expect(shown.at(-1)).toBe('signedOut');
    expect(localStorage.getItem('myclash:schedule:fal')).toBeNull();
    next.answer = of('Ben');
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect(shown.at(-1)).toBe('Ben');
  },
);

it('nothing moves when another value of the phone changes', async () => {
  const before = shown.length;
  await act(async () =>
    window.dispatchEvent(new StorageEvent('storage', { key: 'myclash:schedule:lyon' })),
  );
  expect(shown).toHaveLength(before);
});
