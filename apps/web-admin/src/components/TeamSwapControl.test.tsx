import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { I18nProvider } from '@/i18n/I18nProvider';
import { countsFor, swapHeld, TeamSwapControl, withCount, withWho } from './TeamSwapControl';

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
    expect(withWho(exchanges, 'alternating', {})).toEqual({ ...exchanges, who: 'alternating' });
    expect(withWho({ ...exchanges, count: 'points' }, 'alternating', {})).toEqual({
      who: 'alternating',
      count: 'seconds',
      every: 30,
    });
    expect(withWho(null, 'together', {})).toEqual({
      who: 'together',
      count: 'seconds',
      every: 30,
    });
    expect(withWho(exchanges, 'none', {})).toBeNull();
  });

  it('"Each team on its own" counts points only, refused or not (S4)', () => {
    const seconds = { who: 'together', count: 'seconds', every: 30 } as const;
    const own = { count: 'points', every: 5, who: 'own' };
    expect(withWho(seconds, 'own', {})).toEqual(own);
    expect(countsFor('own', {})).toEqual({ offered: ['points'], refused: [] });
    // Refused as it stands, with survivor's reason: never another count.
    expect(withWho(seconds, 'own', { bestOf: { finals: 3 } })).toEqual(own);
    expect(countsFor('own', { scoringUnit: 'venues' })).toEqual({
      offered: [],
      refused: [{ code: 'survivor_with_venues' }],
    });
  });

  it('holds a survivor rule the rest of the format refuses, and only that one (S4)', () => {
    const own = { count: 'points', every: 5, who: 'own' } as const;
    expect(swapHeld(own, {})).toBe(false);
    expect(swapHeld(own, { bestOf: { pool: 1, bracket: 3, finals: 1 } })).toBe(true);
    expect(swapHeld(own, { scoringDirection: 'reverse_zero_loses' })).toBe(true);
    expect(swapHeld({ ...own, who: 'together' }, { scoringDirection: 'reverse_zero_loses' })).toBe(
      false,
    );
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
          <TeamSwapControl
            value={value}
            scoring={venues ? { scoringUnit: 'venues' } : {}}
            onChange={() => undefined}
          />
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

  it('"Who swaps" names a refusal, and the refusal is said out loud when it appears', () => {
    render({ who: 'own', count: 'points', every: 5 });
    const who = container.querySelector('select');
    expect(who?.hasAttribute('aria-describedby')).toBe(false);
    // The live region is in the page before its first message, empty: a region that mounts with
    // its message is not announced by several screen readers.
    const status = container.querySelector('[role="status"]');
    expect(status).not.toBeNull();
    expect(status?.textContent).toBe('');

    // A change elsewhere on the page (here, venues) refuses the rule.
    render({ who: 'own', count: 'points', every: 5 }, true);
    expect(described(who)).toContain('This rule cannot be played: Each team on its own, 5 points');
    expect(container.querySelector('[role="status"]')).toBe(status);
    expect(status?.textContent).toContain(
      'This rule cannot be played: Each team on its own, 5 points',
    );
  });

  it('survivor’s N is what each fighter may take, not "Every" (HIERARCHY, Survivor)', () => {
    render({ who: 'own', count: 'points', every: 5 });
    const every = container.querySelector('input[type="number"]');
    expect(container.querySelector(`label[for="${every?.id}"]`)?.textContent).toBe(
      'Each fighter may take',
    );
    render({ who: 'together', count: 'points', every: 5 });
    expect(container.querySelector(`label[for="${every?.id}"]`)?.textContent).toBe('Every');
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
            <TeamSwapControl
              value={value}
              scoring={{ scoringUnit: 'venues' }}
              onChange={() => undefined}
            />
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
    // Survivor's N is what each fighter may take, not a cadence (HIERARCHY, Survivor).
    render({ who: 'own', count: 'points', every: 5 });
    expect(container.textContent).toContain(
      "Cette règle ne peut pas s'appliquer : Chaque équipe pour soi, 5 points",
    );
  });
});
