// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useCardRow } from './use-card-row';

/** Which card "next" goes to while the row still moves. Five cards of 100, in a row that shows one of them. */

let root: Root;
let list: HTMLElement;
let seen: ReturnType<typeof useCardRow>;
/** The row glides: it is asked for a place, and the test moves it. */
const asked = vi.fn();

function Probe() {
  seen = useCardRow();
  return (
    <ul ref={seen.row} {...seen.rowEvents}>
      {[0, 1, 2, 3, 4].map((card) => (
        <li key={card} />
      ))}
    </ul>
  );
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  asked.mockClear();
  const container = document.createElement('div');
  root = createRoot(container);
  act(() => root.render(<Probe />));
  list = container.querySelector('ul')!;
  Object.defineProperties(list, {
    clientWidth: { value: 100 },
    scrollTo: { value: ({ left }: ScrollToOptions) => asked(left) },
  });
  [...list.children].forEach((card, at) =>
    Object.defineProperties(card, { offsetLeft: { value: at * 100 }, offsetWidth: { value: 100 } }),
  );
});
afterEach(() => act(() => root.unmount()));

const next = () => act(() => seen.go(1));
function rowIsAt(left: number) {
  list.scrollLeft = left;
  act(() => void list.dispatchEvent(new Event('scroll')));
}

it('counts a second press from the card that the row goes to', () => {
  next();
  rowIsAt(20);
  next();
  next();
  expect(asked.mock.calls).toEqual([[100], [200], [300]]);
});

it('counts from the card in view once the row is there', () => {
  next();
  rowIsAt(100);
  rowIsAt(0);
  next();
  expect(asked.mock.calls).toEqual([[100], [100]]);
});

it.each(['scrollend', 'wheel', 'pointerdown'])(
  'counts from the card in view when "%s" ended the glide before that card',
  (type) => {
    next();
    next();
    rowIsAt(20);
    act(() => void list.dispatchEvent(new Event(type, { bubbles: true })));
    next();
    expect(asked.mock.calls).toEqual([[100], [200], [100]]);
  },
);
