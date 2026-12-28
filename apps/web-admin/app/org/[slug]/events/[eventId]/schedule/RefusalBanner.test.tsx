import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/I18nProvider';
import type { DayToExtend } from './day-hours-refusal';
import { RefusalBanner } from './RefusalBanner';

/** A drop past the end of the day was refused: the banner offers the hours that hold it (ruling 1877). */
let container: HTMLDivElement;
let root: Root;
const onDismiss = vi.fn();
const onExtend = vi.fn<(day: DayToExtend) => Promise<string | null>>();
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  onDismiss.mockClear();
  onExtend.mockReset().mockResolvedValue(null);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function show(day: DayToExtend | null, dayName: string | null = null, locale: 'en' | 'fr' = 'en') {
  act(() =>
    root.render(
      <I18nProvider locale={locale}>
        <RefusalBanner
          prefix="Change not saved:"
          reason="Too late."
          onDismiss={onDismiss}
          day={day}
          dayName={dayName}
          onExtend={onExtend}
        />
      </I18nProvider>,
    ),
  );
  return [...container.querySelectorAll('button')];
}
const END = { dayIndex: 0, end: '20:00' };

describe('the way out of a refused drop', () => {
  it('names the end, the start or both, of this day', () => {
    const label = (day: DayToExtend) => show(day)[0]!.textContent;
    expect(label(END)).toBe('End this day at 20:00');
    expect(label({ dayIndex: 0, start: '07:00' })).toBe('Start this day at 07:00');
    expect(label({ dayIndex: 0, start: '07:00', end: '20:00' })).toBe(
      'Open this day from 07:00 to 20:00',
    );
  });

  it('names the day when it is not the one on screen', () => {
    expect(show(END, 'Sat 23 May')[0]!.textContent).toBe('End Sat 23 May at 20:00');
    expect(show(END, 'sam. 23 mai', 'fr')[0]!.textContent).toBe('Finir le sam. 23 mai à 20:00');
  });

  it('is only the ✕ for another refusal', () => {
    expect(show(null).map((button) => button.textContent)).toEqual(['✕']);
  });

  it('goes once the hours are saved', async () => {
    const [button] = show(END);
    await act(async () => button!.click());
    expect(onExtend).toHaveBeenCalledWith(END);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('stays and says why when they are not', async () => {
    onExtend.mockResolvedValue('No connection.');
    const [button] = show(END);
    await act(async () => button!.click());
    expect(onDismiss).not.toHaveBeenCalled();
    expect(container.textContent).toContain('No connection.');
    expect(button!.disabled).toBe(false);
  });
});
