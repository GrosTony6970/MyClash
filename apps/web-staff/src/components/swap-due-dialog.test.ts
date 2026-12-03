// @vitest-environment jsdom
/**
 * The "Swap due" window (slice 3a, call 17; rulings 1227, 1283), drawn in jsdom with the words
 * stood in (a key). Lyon (named) is due with Ben chosen; Paris (no names) is due too. The logic is
 * `useFighterPicker`'s (`hooks/swap-due.test.ts`); this is what the official sees and presses.
 */
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SwapPicker } from '../hooks/useFighterPicker';
import { LYON_TEAM } from '../hooks/who-starts.fixtures';
import { pickerEntries } from '../lib/fighter-picker';
import { SwapDueDialog } from './SwapDueDialog';

vi.mock('@myclash/next-i18n/client', () => ({
  useI18n: () => ({
    t: (key: string, values?: Record<string, string>) =>
      values ? `${key}(${Object.values(values).join(',')})` : key,
  }),
}));

beforeAll(() => {
  // jsdom lays nothing out: give each attached element its parent, as a browser would, or the
  // focus trap sees no element.
  Object.defineProperty(HTMLElement.prototype, 'offsetParent', {
    configurable: true,
    get() {
      return this.parentNode;
    },
  });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root;
beforeEach(() => {
  const host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
});

const LYON_DUE = { key: 'team-lyon:r1:s0', k: 1 };
const PARIS_DUE = { key: 'team-paris:r1:s0', k: 1 };

/** Lyon's list with `chosen`, and Paris's line. */
function picker(chosen: string | null): SwapPicker {
  return {
    question: null,
    swap: {
      occasion: {
        kind: 'swap',
        corners: [
          { color: 'red', due: LYON_DUE },
          { color: 'blue', due: PARIS_DUE },
        ],
      },
      sides: [
        {
          corner: 'red',
          teamId: 'team-lyon',
          teamName: 'Lyon',
          entries: pickerEntries(LYON_TEAM),
          number: 1,
          chosen,
          taken: {},
        },
      ],
      lines: [{ corner: 'blue', teamName: 'Paris' }],
    },
    picks: { red: chosen },
    ready: chosen !== null,
    pressing: false,
    ask: vi.fn(),
    askChange: vi.fn(),
    askSwap: vi.fn(),
    pick: vi.fn(),
    confirm: vi.fn(),
    notNow: vi.fn(),
    cancel: vi.fn(),
  };
}

const dialog = () => document.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]');
const button = (testId: string) =>
  document.querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`)!;

describe('the "Swap due" window', () => {
  it('is the shared modal dialog, so the Space key leaves the clock alone', () => {
    act(() => root.render(createElement(SwapDueDialog, { picker: picker('seat-2') })));

    expect(dialog()?.textContent).toContain('pad.swap.due');
  });

  it('shows Lyon’s list with Ben chosen and Paris’s line', () => {
    act(() => root.render(createElement(SwapDueDialog, { picker: picker('seat-2') })));

    const checked = document.querySelector('[role="radio"][aria-checked="true"]');
    expect(checked?.textContent).toContain('Ben');
    expect(document.querySelector('[data-testid="swap-due-line"]')?.textContent).toBe(
      'pad.swap.nowFor(Paris)',
    );
  });

  it('the keyboard: the pick first, then "Back", "Not now", "Swap"; Escape is "Back"', () => {
    const state = picker('seat-2');
    act(() => root.render(createElement(SwapDueDialog, { picker: state })));

    expect(document.activeElement?.textContent).toContain('Ben');
    const order = Array.from(dialog()!.querySelectorAll<HTMLElement>('button'))
      .filter((el) => el.tabIndex >= 0)
      .map((el) => el.dataset['testid']);
    expect(order).toEqual(['who-starts-entry', 'swap-back', 'swap-not-now', 'swap-confirm']);

    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(state.cancel).toHaveBeenCalledTimes(1);
    expect(state.confirm).not.toHaveBeenCalled();
    expect(state.notNow).not.toHaveBeenCalled();
  });

  it('each button does its one thing', () => {
    const state = picker('seat-2');
    act(() => root.render(createElement(SwapDueDialog, { picker: state })));

    act(() => button('swap-confirm').click());
    act(() => button('swap-not-now').click());
    act(() => button('swap-back').click());

    expect(state.confirm).toHaveBeenCalledTimes(1);
    expect(state.notNow).toHaveBeenCalledTimes(1);
    expect(state.cancel).toHaveBeenCalledTimes(1);
  });

  it('"Swap" waits for a pick on each named side; "Not now" never does', () => {
    act(() => root.render(createElement(SwapDueDialog, { picker: picker(null) })));

    expect(button('swap-confirm').disabled).toBe(true);
    expect(button('swap-not-now').disabled).toBe(false);
    expect(document.querySelector('[role="status"]')?.textContent).toBe('pad.changeFighter.pick');
  });

  it('opens on nothing else', () => {
    act(() =>
      root.render(createElement(SwapDueDialog, { picker: { ...picker('seat-2'), swap: null } })),
    );

    expect(dialog()).toBeNull();
  });
});
