import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatDayLabel } from '@myclash/schedule-core';
import { localeToBcp47 } from '@myclash/time';
import type { SuggestConfig } from '@myclash/types';
import { I18nProvider } from '@/i18n/I18nProvider';
import { ProgrammeSheetInputs } from './sheet-inputs';

/** A line per day among the planner's hours (ruling 1875): Sunday closes at 16:00. */
const SHEET = {
  dayStartTime: '08:00',
  dayEndTime: '19:00',
  dayHours: [{ dayIndex: 1, end: '16:00' }],
  middayBreakStart: '12:00',
  middayBreakMinutes: 60,
  poolMatchDurationMinutes: 5,
  eliminationMatchDurationMinutes: 8,
  finalsMatchDurationMinutes: 10,
  matchGapSeconds: 10,
  minRestMinutes: 10,
  tournaments: [],
  breakBetweenSessionsMinutes: 10,
  refereeMeetingDurationMinutes: 30,
  arrivalAndGearCheckMinutes: 90,
} as SuggestConfig;

let container: HTMLDivElement;
let root: Root;
const onEdit = vi.fn();
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  onEdit.mockClear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function show(days: string[], config = SHEET) {
  act(() =>
    root.render(
      <I18nProvider locale="en">
        <ProgrammeSheetInputs config={config} tournaments={[]} days={days} onEdit={onEdit} />
      </I18nProvider>,
    ),
  );
}
const box = (name: string) =>
  container.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`);
function type(input: HTMLInputElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const WEEKEND = ['2026-05-23', '2026-05-24'];
const [SAT, SUN] = WEEKEND.map((day) => formatDayLabel(day, localeToBcp47('en')));

describe('the hours of each day', () => {
  it('has a line per day: its own hours, or the Event’s in a blank box', () => {
    show(WEEKEND);
    expect(box(`Start of ${SAT}`)).toMatchObject({ value: '', placeholder: '08:00' });
    expect(box(`End of ${SUN}`)).toMatchObject({ value: '16:00', placeholder: '19:00' });
  });

  it('saves a day’s own hour, and gives it back to the Event when its box is cleared', () => {
    show(WEEKEND);
    type(box(`Start of ${SAT}`)!, '10:00');
    const dayHours = [{ dayIndex: 0, start: '10:00' }, ...SHEET.dayHours];
    expect(onEdit).toHaveBeenLastCalledWith({ ...SHEET, dayHours }, true);
    type(box(`End of ${SUN}`)!, '');
    expect(onEdit).toHaveBeenLastCalledWith({ ...SHEET, dayHours: [] }, true);
  });

  it('does not save a day that ends before it starts, and says why', () => {
    show(WEEKEND);
    expect(container.querySelector('[role="alert"]')).toBeNull();
    type(box(`Start of ${SUN}`)!, '17:00');
    expect(onEdit.mock.lastCall![1]).toBe(false);
    show(WEEKEND, { ...SHEET, dayHours: [{ dayIndex: 1, start: '17:00', end: '16:00' }] });
    expect(container.querySelector('[role="alert"]')!.textContent).toBe(
      'A day must end after it starts. Nothing is saved until it does.',
    );
  });

  it('drops the hours of a day the Event no longer has: they would block every save', () => {
    show(WEEKEND, { ...SHEET, dayHours: [{ dayIndex: 2, start: '18:00' }] });
    expect(container.querySelector('[role="alert"]')).toBeNull();
    const dayEnd = [...container.querySelectorAll('label')].find((label) =>
      label.textContent!.startsWith('Day end'),
    )!;
    type(dayEnd.querySelector('input')!, '17:00');
    expect(onEdit).toHaveBeenLastCalledWith({ ...SHEET, dayEndTime: '17:00', dayHours: [] }, true);
  });

  it('has no line on a one-day Event, but for a day that has its own hours already', () => {
    show(['2026-05-23'], { ...SHEET, dayHours: [] });
    expect(box(`End of ${SAT}`)).toBeNull();
    show(['2026-05-23'], { ...SHEET, dayHours: [{ dayIndex: 0, end: '16:00' }] });
    expect(box(`End of ${SAT}`)).toMatchObject({ value: '16:00' });
  });
});
