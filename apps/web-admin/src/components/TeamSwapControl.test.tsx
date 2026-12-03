import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { I18nProvider } from '@/i18n/I18nProvider';
import { TeamSwapControl, withCount, withWho } from './TeamSwapControl';

/**
 * The swap rule's one owner (slice 3a): a "who" or count change keeps the rule legal, and its
 * words read in English and in French. Its bounds are the engine's own (`EVERY_BOUNDS`).
 */
describe('a change keeps the rule legal', () => {
  it('a count change starts "every" again at the count’s default', () => {
    const rule = { who: 'together', count: 'points', every: 60 } as const;
    expect(withCount(rule, 'exchanges')).toEqual({ ...rule, count: 'exchanges', every: 3 });
    expect(withCount(rule, 'seconds').every).toBe(30);
    expect(withCount({ ...rule, count: 'seconds' }, 'points').every).toBe(5);
  });

  it('a "who" change keeps an allowed count and its "every", else takes the first allowed', () => {
    const exchanges = { who: 'together', count: 'exchanges', every: 7 } as const;
    expect(withWho(exchanges, 'alternating', false)).toEqual({ ...exchanges, who: 'alternating' });
    expect(withWho({ ...exchanges, count: 'points' }, 'alternating', false)).toEqual({
      who: 'alternating',
      count: 'seconds',
      every: 30,
    });
    expect(withWho(null, 'together', false)).toEqual({
      who: 'together',
      count: 'seconds',
      every: 30,
    });
    expect(withWho(exchanges, 'none', false)).toBeNull();
  });
});

describe('to a screen reader', () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  const render = (value: Parameters<typeof TeamSwapControl>[0]['value'], venues = false) =>
    act(() =>
      root.render(
        <I18nProvider locale="en">
          <TeamSwapControl value={value} venues={venues} onChange={() => undefined} />
        </I18nProvider>,
      ),
    );
  /** The words the element's `aria-describedby` names, joined. */
  const described = (element: Element | null) =>
    (element?.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent ?? '')
      .join(' ');

  it('"Every" names its unit, and its bounds in words while it does not fit', () => {
    render({ who: 'together', count: 'seconds', every: 30 });
    const every = container.querySelector('input[type="number"]');
    expect(described(every)).toBe('seconds');

    render({ who: 'together', count: 'seconds', every: 4 });
    expect(described(every)).toBe('seconds From 5 to 3600 seconds.');
    expect(container.textContent).toContain('From 5 to 3600 seconds.');
  });

  it('"Counted in" names the line that says a refused rule cannot be played', () => {
    render({ who: 'together', count: 'points', every: 5 }, true);
    const count = container.querySelectorAll('select')[1] ?? null;
    expect(described(count)).toContain(
      'This rule cannot be played: Both teams together, every 5 points',
    );
  });
});

describe('in French', () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('a venues bout says why no points rule is offered, and a refused rule reads as it stands', () => {
    const render = (value: Parameters<typeof TeamSwapControl>[0]['value']) =>
      act(() =>
        root.render(
          <I18nProvider locale="fr">
            <TeamSwapControl value={value} venues onChange={() => undefined} />
          </I18nProvider>,
        ),
      );

    render({ who: 'together', count: 'seconds', every: 30 });
    expect(container.textContent).toContain(
      "Un changement tous les N points ne peut pas s'appliquer à un assaut compté en venues.",
    );
    render({ who: 'together', count: 'points', every: 5 });
    expect(container.textContent).toContain(
      "Cette règle ne peut pas s'appliquer : Les deux équipes ensemble, tous les 5 points",
    );
  });
});
