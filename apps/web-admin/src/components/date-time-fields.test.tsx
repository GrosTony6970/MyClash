// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { I18nProvider } from '@/i18n/I18nProvider';
import { IsoDatePicker } from './IsoDatePicker';
import { Time24Input } from './Time24Input';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The field's label, as its page hands it over. */
const LABEL = 'Start date';

let host: HTMLDivElement;
let root: Root;
let saved: string;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('a time field', () => {
  function Field() {
    const [value, setValue] = useState('08:00');
    saved = value;
    return <Time24Input value={value} onChange={setValue} />;
  }
  const input = () => host.querySelector('input')!;
  const type = (text: string) =>
    act(async () => {
      input().focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        input(),
        text,
      );
      input().dispatchEvent(new Event('input', { bubbles: true }));
      input().blur();
    });
  beforeEach(() =>
    act(async () =>
      root.render(
        <I18nProvider locale="fr">
          <Field />
        </I18nProvider>,
      ),
    ),
  );

  it.each([
    ['14 h 30', '14:30'],
    ['9 h 30', '09:30'],
  ])('holds %s whole, and reads it as %s', async (typed, time) => {
    // A script writes past `maxLength`: a hand is cut at it.
    await type(typed.slice(0, input().maxLength));
    expect(saved).toBe(time);
  });

  it('takes the time as it is written in French', async () => {
    await type('9h30');
    expect(saved).toBe('09:30');
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it('says what is not a time, and keeps the one it had', async () => {
    await type('midi');
    expect(saved).toBe('08:00');
    expect(input().value).toBe('08:00');
    expect(host.querySelector('[role="alert"]')!.textContent).toContain('« midi »');
    expect(input().getAttribute('aria-describedby')).toBe(host.querySelector('[role="alert"]')!.id);
    await type('10');
    expect(saved).toBe('10:00');
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });
});

describe('the calendar of a date field', () => {
  function Field() {
    const [value, setValue] = useState('');
    saved = value;
    return (
      <IsoDatePicker
        id="start"
        label={LABEL}
        value={value}
        onChange={setValue}
        min="2027-03-01"
        previousMonthLabel="<"
        nextMonthLabel=">"
        weekdayLabels={['M', 'T', 'W', 'T', 'F', 'S', 'S']}
      />
    );
  }
  const field = () => host.querySelector<HTMLButtonElement>('#start')!;
  const days = () => host.querySelectorAll('[aria-pressed]').length;
  beforeEach(() =>
    act(async () =>
      root.render(
        <I18nProvider locale="en">
          <Field />
        </I18nProvider>,
      ),
    ),
  );

  it.each([
    ['Escape', () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))],
    [
      'a press outside',
      () => document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })),
    ],
    ['its own button', () => field().click()],
  ])('closes with no day picked: %s', async (_how, close) => {
    expect(field().textContent).toBe('Choose a day');
    await act(async () => field().click());
    expect(days()).toBe(31);
    await act(async () => void close());
    expect(days()).toBe(0);
    expect(saved).toBe('');
  });

  it('is read with its label and its day, and marks the day picked', async () => {
    await act(async () => field().click());
    const fifth = [...host.querySelectorAll('button')].find((b) => b.textContent === '5')!;
    await act(async () => fifth.click());
    expect(saved).toBe('2027-03-05');
    const named = field().getAttribute('aria-labelledby')!.split(' ');
    expect(named.map((id) => document.getElementById(id)!.textContent).join(' ')).toBe(
      'Start date 2027-03-05',
    );
    await act(async () => field().click());
    expect(host.querySelector('[aria-pressed="true"]')!.textContent).toBe('5');
  });
});
