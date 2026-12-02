// @vitest-environment jsdom
/**
 * Where the keyboard lands in the fighter picker (closing review C, Minor 1). Story: Lyon has Anna
 * (1) on; "Change fighter · Lyon" opens with Ben (2) pre-chosen. The focus went to seat 1 (Anna,
 * not the pick): a screen reader said "1 Anna, not checked", and Enter picked her. Shift+Tab from
 * Ben left the dialog for the button behind it (over the round break, the protest button).
 *
 * The real dialog, drawn in jsdom, with the words stood in (a key).
 */
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FighterPicker } from '../hooks/useFighterPicker';
import { LYON_TEAM } from '../hooks/who-starts.fixtures';
import { pickerEntries } from '../lib/fighter-picker';
import { WhoStartsDialog } from './WhoStartsDialog';

vi.mock('@myclash/next-i18n/client', () => ({ useI18n: () => ({ t: (key: string) => key }) }));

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
let behind: HTMLButtonElement;

beforeEach(() => {
  // The page behind the dialog: its last button (the protest button over the round break).
  behind = document.createElement('button');
  behind.textContent = 'protest';
  const host = document.createElement('div');
  document.body.append(host, behind);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
});

/** "Change fighter · Lyon", one side, with `chosen` pre-chosen. */
function picker(chosen: string | null): FighterPicker {
  const entries = pickerEntries(LYON_TEAM);
  return {
    question: {
      occasion: { kind: 'change', corner: 'red' },
      sides: [
        {
          corner: 'red',
          teamId: 'team-lyon',
          teamName: 'Lyon',
          entries,
          number: 1,
          chosen,
          taken: {},
        },
      ],
    },
    picks: { red: chosen },
    ready: chosen !== null,
    ask: vi.fn(),
    askChange: vi.fn(),
    pick: vi.fn(),
    confirm: vi.fn(),
    cancel: vi.fn(),
  } as FighterPicker;
}

const radios = () => Array.from(document.querySelectorAll<HTMLElement>('[role="radio"]'));

const shiftTab = () => {
  const event = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, cancelable: true });
  document.dispatchEvent(event);
};

describe('the keyboard in the fighter picker', () => {
  it('opens on the pick, not on seat 1', () => {
    act(() => root.render(createElement(WhoStartsDialog, { picker: picker('seat-2') })));

    expect(document.activeElement).toBe(radios()[1]);
    expect(document.activeElement?.getAttribute('aria-checked')).toBe('true');
  });

  it('opens on the first entry of a side with no pick', () => {
    act(() => root.render(createElement(WhoStartsDialog, { picker: picker(null) })));

    expect(document.activeElement).toBe(radios()[0]);
  });

  it('keeps Shift+Tab from the pick inside the dialog', () => {
    act(() => root.render(createElement(WhoStartsDialog, { picker: picker('seat-2') })));
    radios()[1]!.focus();

    shiftTab();

    expect(document.activeElement).toBe(
      document.querySelector('[data-testid="who-starts-confirm"]'),
    );
    expect(document.activeElement).not.toBe(behind);
  });
});
