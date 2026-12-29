// @vitest-environment jsdom
import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { HelpTooltip } from '../components/HelpTooltip';
import { useFocusTrap } from './useFocusTrap';

/**
 * The focus trap of every dialog (closing review C, Minor 1): it holds the elements Tab can reach
 * (`tabIndex >= 0`), never a button taken out of the Tab order. A radio group is one Tab stop: its
 * other entries are `tabIndex=-1`. Story: "Change fighter · Lyon", Ben (2) pre-chosen. The focus
 * went to seat 1 (Anna, not the pick), and Shift+Tab from Ben left the dialog for the button behind
 * it (over the round break, the protest button).
 */
beforeAll(() => {
  // jsdom lays nothing out, so every element has a null offsetParent and the trap would see no
  // element. Give each attached element its parent, as a browser would.
  Object.defineProperty(HTMLElement.prototype, 'offsetParent', {
    configurable: true,
    get() {
      return this.parentNode;
    },
  });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
});

/** A picker with Anna (1) and Ben (2, the pick, the group's one Tab stop), then Cancel. */
function Picker() {
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(true, ref);
  return (
    <div ref={ref}>
      <div role="radiogroup">
        <button type="button" role="radio" aria-checked={false} tabIndex={-1}>
          Anna
        </button>
        <button type="button" role="radio" aria-checked={true} tabIndex={0}>
          Ben
        </button>
      </div>
      <button type="button">Cancel</button>
    </div>
  );
}

/** A choice with its help mark before it, as "Strategy ⓘ" in the bracket's Re-seed window. */
function Helped() {
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(true, ref);
  return (
    <div ref={ref}>
      <HelpTooltip text="What each strategy does" />
      <select />
    </div>
  );
}

const button = (name: string) =>
  Array.from(document.querySelectorAll('button')).find((one) => one.textContent === name)!;

const tab = (shiftKey = false) => {
  const event = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, cancelable: true });
  document.dispatchEvent(event);
  return event.defaultPrevented;
};

describe('useFocusTrap', () => {
  it('focuses the first element Tab can reach: the pick, not an entry out of the Tab order', () => {
    act(() => root.render(<Picker />));

    expect(document.activeElement).toBe(button('Ben'));
  });

  it('passes over a help mark, whose bubble would open over the dialog', () => {
    act(() => root.render(<Helped />));

    expect(document.activeElement?.tagName).toBe('SELECT');
  });

  it('wraps Shift+Tab from the pick to the last element, inside the dialog', () => {
    act(() => root.render(<Picker />));
    button('Ben').focus();

    expect(tab(true)).toBe(true);
    expect(document.activeElement).toBe(button('Cancel'));
  });

  it('wraps Tab from the last element to the pick', () => {
    act(() => root.render(<Picker />));
    button('Cancel').focus();

    expect(tab()).toBe(true);
    expect(document.activeElement).toBe(button('Ben'));
  });
});
