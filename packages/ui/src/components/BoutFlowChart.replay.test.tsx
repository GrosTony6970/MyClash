// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { DEFAULT_MATCH_FORMAT_CONFIG, DEFAULT_SCORING_CONFIG } from '@myclash/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildBoutFlow } from '../utils/bout-flow';
import { BoutFlowChart, type BoutFlowChartProps } from './BoutFlowChart';

/**
 * The line during a replay (rulings 1951, 1965): `drawnUpTo`, `quiet` and `onPick`. The pad and the TV
 * pass none of the three, and keep the line they had.
 */
const hit = (n: number, scoringSide: 'red' | 'blue' | null) => ({
  id: `hit-${n}`,
  sequence: n,
  type: scoringSide ? ('clean' as const) : ('double' as const),
  voided: false,
  occurredAt: `2026-12-26T10:0${n}:00.000Z`,
  clockTimeMs: null,
  scoringSide,
  scoreDelta: scoringSide ? 1 : null,
});
/** Red, a double, blue, red: 2–1. */
const series = buildBoutFlow({
  corrections: [],
  exchanges: [hit(1, 'red'), hit(2, null), hit(3, 'blue'), hit(4, 'red')],
  penalties: [],
  redSideId: 'reg-lea',
  blueSideId: 'reg-marc',
  matchFormat: DEFAULT_MATCH_FORMAT_CONFIG,
  phaseType: 'pool',
  roundsRun: false,
});
const chart = (more: Partial<BoutFlowChartProps> = {}) => (
  <BoutFlowChart
    series={series}
    config={DEFAULT_SCORING_CONFIG}
    redName="Léa Fontaine"
    blueName="Marc Petit"
    redColour={null}
    blueColour={null}
    surface="light"
    scale="page"
    t={(key) => key}
    {...more}
  />
);

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
const show = (more: Partial<BoutFlowChartProps>) => act(() => root.render(chart(more)));
const svg = () => host.querySelector('svg')!;
const later = () => host.querySelector('svg > g[opacity]');
/** The lines and the marks of the part that is drawn in full. */
const drawn = (what: string) =>
  [...host.querySelectorAll(what)].filter((one) => !later()?.contains(one));
const ends = (paths: Element[]) =>
  paths.map(
    (path) =>
      path
        .getAttribute('d')!
        .match(/H ([\d.]+)/gu)
        ?.at(-1) ?? 'nowhere',
  );

describe('drawnUpTo', () => {
  it('draws the line to that hit, and what comes later faint, on the axes of the whole round', () => {
    show({});
    const whole = drawn('path').map((path) => path.getAttribute('d')!);
    const words = [...host.querySelectorAll('text')].map((one) => one.outerHTML);

    show({ drawnUpTo: 3 });
    const part = drawn('path').map((path) => path.getAttribute('d')!);
    expect(part).toHaveLength(2);
    // The same line, cut: no point of it moved.
    part.forEach((path, side) => expect(whole[side]!.startsWith(path)).toBe(true));
    expect(ends(drawn('path'))).not.toContain(ends([...later()!.querySelectorAll('path')])[0]);
    expect([...later()!.querySelectorAll('path')].map((path) => path.getAttribute('d'))).toEqual(
      whole,
    );
    expect([...host.querySelectorAll('text')].map((one) => one.outerHTML)).toEqual(words);
  });

  it('draws a mark in full once its hit is there: the double is hit 2', () => {
    const doubles = () => drawn('line[stroke-linecap="round"]').length;
    show({ drawnUpTo: 1 });
    expect(doubles()).toBe(0);
    show({ drawnUpTo: 2 });
    expect(doubles()).toBe(1);
  });

  it('is the start at 0, with nothing drawn yet, and the whole line at the last hit', () => {
    show({ drawnUpTo: 0 });
    expect(ends(drawn('path'))).toEqual(['nowhere', 'nowhere']);
    show({ drawnUpTo: 4 });
    expect(later()).toBeNull();
  });
});

describe('quiet', () => {
  it('silences the sentence under the line, and leaves it there to read', () => {
    show({ quiet: true, highlightNumber: 3 });
    expect(host.querySelector('[aria-live="polite"]')).toBeNull();
    expect(host.textContent).toContain('#3 · Léa Fontaine 1 – Marc Petit 1');
  });
});

describe('onPick', () => {
  const at = (type: string, clientX: number) =>
    act(() => void svg().dispatchEvent(new MouseEvent(type, { bubbles: true, clientX })));
  const press = (key: string) =>
    act(() => void svg().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })));

  it('says the hit under a finger that comes down, never one that a mouse passes over', () => {
    const onPick = vi.fn();
    const onHighlightChange = vi.fn();
    show({ onPick, onHighlightChange });
    vi.spyOn(svg(), 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 600, 220));
    at('pointermove', 590);
    expect([onPick.mock.calls, onHighlightChange.mock.calls]).toEqual([[], [[4]]]);
    at('pointerdown', 590);
    expect(onPick.mock.calls).toEqual([[4]]);
  });

  it('says the hit that a key goes to, 0 for Home, and nothing for Escape', () => {
    const onPick = vi.fn();
    show({ onPick, onHighlightChange: vi.fn(), highlightNumber: 2 });
    for (const key of ['ArrowRight', 'ArrowLeft', 'End', 'Home', 'Escape', 'a']) press(key);
    expect(onPick.mock.calls).toEqual([[3], [1], [4], [0]]);
  });
});

describe('a caller that passes none of the three', () => {
  it('has both lines whole, nothing faint, a live sentence, and the same markup with a null', () => {
    const plain = renderToStaticMarkup(chart());
    expect(plain.match(/<path /gu)).toHaveLength(2);
    expect(plain).not.toMatch(/<g opacity/u);
    expect(plain).toContain('aria-live="polite"');
    expect(renderToStaticMarkup(chart({ drawnUpTo: null, quiet: false }))).toBe(plain);
  });

  it('is told of a hit by its highlight alone', () => {
    const onHighlightChange = vi.fn();
    show({ onHighlightChange, highlightNumber: 2 });
    for (const key of ['ArrowRight', 'Home', 'Escape']) press(key);
    expect(onHighlightChange.mock.calls).toEqual([[3], [0], [null]]);
    function press(key: string) {
      act(() => void svg().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })));
    }
  });
});
