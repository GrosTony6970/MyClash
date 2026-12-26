// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TICK_MS } from './lengths';
import { ScoreNumeral } from './ScoreNumeral';

/** The numeral's markup. When a number ticks is `tick.ts`'s rule, and tested there. */
let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const show = (value: number, armed = true) =>
  act(() => root.render(<ScoreNumeral value={value} identity="bout-1:" armed={armed} />));
const glyph = () => host.querySelector<HTMLElement>('.motion-numeral > span')!;

describe('ScoreNumeral', () => {
  it('is the number alone at first render, with the classes and the colour it is given', () => {
    const html = renderToStaticMarkup(
      <ScoreNumeral
        value={3}
        identity="bout-1:"
        armed
        className="text-6xl"
        style={{ color: 'red' }}
      />,
    );

    expect(html).toBe(
      '<span class="motion-numeral text-6xl" style="color:red"><span class="inline-block">3</span></span>',
    );
  });

  it('ticks up on 3 to 4 and down on 4 to 3; its text is one number all the time', () => {
    show(3);
    show(4);
    expect(glyph().className).toBe('inline-block motion-tick-up');
    expect(glyph().dataset['from']).toBe('3');
    expect(host.textContent).toBe('4');

    show(3);
    expect(glyph().className).toBe('inline-block motion-tick-down');
    expect(glyph().dataset['from']).toBe('4');
    expect(host.textContent).toBe('3');
  });

  it('is still while it is not armed', () => {
    show(3, false);
    show(4, false);

    expect(host.innerHTML).toBe(
      '<span class="motion-numeral"><span class="inline-block">4</span></span>',
    );
  });

  it('draws a second tick as a new glyph, so that the movement starts again', () => {
    show(3);
    show(4);
    const first = glyph();
    show(5);

    expect(glyph()).not.toBe(first);
    expect(glyph().className).toBe('inline-block motion-tick-up');
  });

  it('is still again after the length of the tick', () => {
    show(3);
    show(4);
    act(() => vi.advanceTimersByTime(TICK_MS));

    expect(glyph().className).toBe('inline-block');
    expect(glyph().hasAttribute('data-from')).toBe(false);
  });
});
