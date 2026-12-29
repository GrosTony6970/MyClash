/** The gestures of the board that lost something: a dragged bar, a refused form, the ticks (UX U33-U37). */
import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { openEventPage, type OpenedPage } from '../archived-page.fixtures';
import SchedulePage from './page';

vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'club', eventId: 'ev1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@/lib/supabase-browser', () => ({ useRealtimeWithFallback: () => undefined }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

const EVENT = '/api/v1/events/ev1';
const DAY = '2027-05-22';
const bout = (id: string, over = {}) => ({
  ...{ id, label: id, status: 'scheduled', liceId: null, scheduledAt: null, durationMinutes: 10 },
  ...{ tournamentName: 'Longsword', poolId: 'p1', poolName: 'Pool 1', phaseType: 'pool', ...over },
});
const LUNCH = {
  ...{ id: 'bar-1', dayIndex: 0, blockType: 'break', label: 'Lunch', storedLabel: 'Lunch' },
  ...{ startTime: '12:00', endTime: '13:00', colorHex: null },
};
const reads = (over = {}) => ({
  [EVENT]: {
    ...{ id: 'ev1', name: 'Open', status: 'published', timezone: 'UTC' },
    ...{ start_date: DAY, end_date: '2027-05-23' },
  },
  [`${EVENT}/lices`]: [{ id: 'L1', name: 'Piste 1', sortOrder: 0, venueId: null }],
  [`${EVENT}/schedule`]: [bout('m1'), bout('m2')],
  [`${EVENT}/programme`]: [LUNCH],
  [`${EVENT}/programme/planner/blocks`]: [LUNCH],
  [`${EVENT}/schedule/changes`]: { undo: null, redo: null, entries: [] },
  [`${EVENT}/live-state`]: null,
  [`${EVENT}/referee-crew-conflicts`]: { conflicts: [], checkedAt: '' },
  [`${EVENT}/referee-match-assignments`]: { assignments: [], registrations: [], teamMembers: [] },
  ...over,
});

let page: OpenedPage;
beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => page.unmount());

const text = () => document.body.textContent ?? '';
const button = (label: string | RegExp) =>
  [...document.querySelectorAll('button')].find((b) =>
    typeof label === 'string' ? b.textContent === label : label.test(b.textContent ?? ''),
  )!;
const press = async (el: HTMLElement) => {
  await act(async () => el.click());
  await page.settle();
};
/** Five minutes on the board, at its first zoom. */
const ROW_PX = 22;
/** The drop column of the one piste. */
const column = () =>
  document.querySelector<HTMLElement>('.border-l.border-border.transition-colors')!;
const fire = (el: Element, type: string, clientY: number) =>
  act(async () => void el.dispatchEvent(new MouseEvent(type, { bubbles: true, clientY })));
const type = (el: HTMLInputElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
const windowOf = () => document.querySelector<HTMLElement>('[role="dialog"]');

describe('a dragged bar', () => {
  it('stays under the hand: grabbed in its middle and moved a quarter of an hour, it moves as much', async () => {
    page = await openEventPage(<SchedulePage />, reads());
    // The planner beside the board lists the bar too: the one of the board is the drawn one.
    const bar = [...document.querySelectorAll<HTMLElement>('[draggable="true"].cursor-grab')].find(
      (el) => el.textContent?.includes('Lunch'),
    )!;
    // Half an hour below its top: the day opens at 08:00, under 80 px of names.
    const grabbedAt = 80 + (4 * 12 + 6) * ROW_PX;
    await fire(bar, 'dragstart', grabbedAt);
    await fire(column(), 'dragover', grabbedAt + 3 * ROW_PX);
    const ghost = document.querySelector('[data-testid="drag-ghost"]')!;
    expect(ghost.textContent).toContain('12:15');
    expect(ghost.textContent).toContain('13:15');
  });
});

describe('the × of a run on the Blocks view', () => {
  it('asks before its bouts lose their place, as on the Detailed view', async () => {
    const placed = { liceId: 'L1', scheduledAt: `${DAY}T09:00:00.000Z` };
    page = await openEventPage(
      <SchedulePage />,
      reads({ [`${EVENT}/schedule`]: [bout('m1', placed)] }),
    );
    const cross = document.querySelector<HTMLElement>('button[aria-label^="Unschedule"]')!;
    await press(cross);
    expect(page.writes()).toEqual([]);
    expect(windowOf()!.textContent).toContain('This will unschedule 1 match');
    await press(
      [...windowOf()!.querySelectorAll('button')].find((b) => b.textContent === 'Clear')!,
    );
    expect(page.writes()).toHaveLength(1);
  });
});

describe('the panel beside the board (UX U46)', () => {
  const placed = { liceId: 'L1', scheduledAt: `${DAY}T09:00:00.000Z` };
  const planned = { [`${EVENT}/schedule`]: [bout('m1', placed)] };
  const panel = () =>
    document.querySelector('[aria-label="Expand panel"], [aria-label="Collapse panel"]') ??
    [...document.querySelectorAll('button')].find((b) => /^[«»]$/.test(b.textContent ?? ''))!;

  it('is folded when the plan is complete, and opens once a bout leaves the board', async () => {
    page = await openEventPage(
      <SchedulePage />,
      reads(planned),
      new Proxy({}, { has: () => true, get: () => ({}) }),
    );
    expect(panel().getAttribute('aria-expanded')).toBe('false');
    await press(document.querySelector<HTMLElement>('button[aria-label^="Unschedule"]')!);
    await press(
      [...windowOf()!.querySelectorAll('button')].find((b) => b.textContent === 'Clear')!,
    );
    expect(panel().getAttribute('aria-expanded')).toBe('true');
    // Placed again, the bout is no reason to fold the panel under the hand.
    const chip = [...document.querySelectorAll<HTMLElement>('[draggable="true"]')].find((el) =>
      el.textContent?.includes('Pool 1'),
    )!;
    await fire(chip, 'dragstart', 400);
    await fire(column(), 'drop', 400);
    await page.settle();
    expect(document.querySelector('button[aria-label^="Unschedule"]')).not.toBeNull();
    expect(panel().getAttribute('aria-expanded')).toBe('true');
  });

  it('is open while something waits, and as the organiser left it once they chose', async () => {
    page = await openEventPage(<SchedulePage />, reads());
    expect(panel().getAttribute('aria-expanded')).toBe('true');
    page.unmount();
    page = await openEventPage(<SchedulePage />, reads(planned));
    await press(panel() as HTMLElement);
    page.unmount();
    page = await openEventPage(<SchedulePage />, reads(planned));
    expect(panel().getAttribute('aria-expanded')).toBe('true');
    window.localStorage.clear();
  });
});

describe('the window of a new bar', () => {
  it('keeps what was typed when the server refuses it, and says why in the window', async () => {
    page = await openEventPage(<SchedulePage />, reads());
    await fire(column(), 'dblclick', 400);
    const name = windowOf()!.querySelector('input')!;
    await type(name, 'Prize giving');
    await press(button('Save'));
    expect(page.writes()).toHaveLength(1);
    expect(windowOf()!.querySelector('input')!.value).toBe('Prize giving');
    expect(windowOf()!.querySelector('[role="alert"]')!.textContent).toContain('read-only');
    // A new bar moves nothing: only one that is there can.
    expect(text()).not.toContain('A new start moves');
  });
});

describe('"Schedule selected"', () => {
  it('counts the groups on screen, and says that it runs until the last one answers', async () => {
    let answer: (value: unknown) => void = () => undefined;
    const held = new Promise((resolve) => (answer = resolve));
    // Each save of one gesture carries the gesture's id: the server here answers any of them.
    const doors = new Proxy({}, { has: () => true, get: () => held });
    page = await openEventPage(<SchedulePage />, reads(), doors);
    const tick = [...document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find(
      (box) => box.getAttribute('aria-label')?.includes('Pool 1'),
    )!;
    await press(tick);
    await act(async () => button('Schedule selected (1)').click());
    expect(button('Scheduling…').disabled).toBe(true);
    await act(async () => answer({}));
    await page.settle();
    expect(button('Scheduling…')).toBeUndefined();
  });
});

describe('the CSV of the schedule', () => {
  it('says which days it holds, and how many bouts it leaves out', async () => {
    URL.createObjectURL = () => 'blob:csv';
    URL.revokeObjectURL = () => undefined;
    HTMLAnchorElement.prototype.click = () => undefined;
    page = await openEventPage(<SchedulePage />, reads());
    await press(button(/CSV/));
    const choice = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')][0];
    if (choice) await press(choice);
    expect(text()).toContain('It holds the 2 days of the event.');
    expect(text()).toContain('left out: 2.');
  });
});
