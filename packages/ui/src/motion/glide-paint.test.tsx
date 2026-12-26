// @vitest-environment jsdom
import { act, StrictMode, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGlide } from './hooks';
import { GLIDE_MS } from './lengths';

/**
 * `useGlide` in a page. jsdom lays nothing out and animates nothing, so the page is made here: every
 * element is a row of 40 px under its elder siblings, a box is not displayed under `hidden`, and
 * `animate` records its call. As in a browser, an offset counts from the nearest positioned
 * ancestor: the list where it is positioned, the `<body>` where it is not.
 */
const ROW = 40;

interface Played {
  id: string;
  from: unknown;
  animation: { playState: string; cancel: () => void };
}
let played: Played[];
/** How far each running row is from its place, as the browser's computed style says it. */
let drawnAt: Record<string, number>;
let lessMotion: boolean;
let root: Root;
let host: HTMLDivElement;

function animate(this: HTMLElement, keyframes: Keyframe[], options: KeyframeAnimationOptions) {
  expect(options).toEqual({ duration: GLIDE_MS, easing: 'ease-out' });
  expect(keyframes[1]).toEqual({ transform: 'none' });
  const animation = {
    playState: 'running',
    cancel: vi.fn(() => (animation.playState = 'idle')),
  };
  played.push({ id: this.dataset.glideId!, from: keyframes[0]!.transform, animation });
  return animation;
}

const define = (name: string, get: (this: HTMLElement) => unknown) =>
  Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get });

const pageTop = (element: Element): number =>
  element === document.body
    ? 0
    : pageTop(element.parentElement!) + [...element.parentElement!.children].indexOf(element) * ROW;

beforeEach(() => {
  played = [];
  drawnAt = {};
  lessMotion = false;
  const displayed = (element: Element) => element.closest('[hidden]') === null;
  define('offsetLeft', () => 0);
  define('offsetParent', function () {
    if (!displayed(this)) return null;
    return this.parentElement!.closest('[data-positioned]') ?? document.body;
  });
  define('offsetTop', function () {
    return this.offsetParent ? pageTop(this) - pageTop(this.offsetParent) : 0;
  });
  define('getClientRects', function () {
    return () => (displayed(this) ? [{}] : []);
  });
  Object.assign(HTMLElement.prototype, { animate });
  vi.stubGlobal('matchMedia', () => ({ matches: lessMotion }));
  vi.stubGlobal('getComputedStyle', (element: HTMLElement) => ({
    transform: String(drawnAt[element.dataset.glideId!] ?? 0),
  }));
  vi.stubGlobal(
    'DOMMatrixReadOnly',
    class {
      m41 = 0;
      m42: number;
      constructor(transform: string) {
        this.m42 = Number(transform);
      }
    },
  );
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const name of ['offsetLeft', 'offsetParent', 'offsetTop', 'getClientRects', 'animate'])
    Reflect.deleteProperty(HTMLElement.prototype, name);
});

interface TableProps {
  order: string;
  armed?: boolean;
  hidden?: boolean;
  /** Rows in the list, above the others, that the hook does not know. */
  above?: number;
  /** Blocks of the page above the list. */
  before?: number;
  /** The list is the box that its rows' offsets count from. */
  positioned?: boolean;
  onSetChange?: 'still' | 'survivors';
}

function Table({
  order,
  armed = true,
  hidden = false,
  above = 0,
  before = 0,
  positioned,
  onSetChange = 'still',
}: TableProps) {
  const list = useRef<HTMLUListElement>(null);
  const ids = order.split('');
  useGlide(list, ids, { armed, onSetChange });
  return (
    <>
      {Array.from({ length: before }, (_, at) => (
        <p key={at} />
      ))}
      <ul ref={list} hidden={hidden} data-positioned={positioned || undefined}>
        {Array.from({ length: above }, (_, at) => (
          <li key={`above-${at}`} />
        ))}
        {ids.map((id) => (
          <li key={id} data-glide-id={id} />
        ))}
      </ul>
    </>
  );
}

const show = (props: TableProps) =>
  act(() =>
    root.render(
      <StrictMode>
        <Table {...props} />
      </StrictMode>,
    ),
  );
const starts = () => Object.fromEntries(played.map(({ id, from }) => [id, from]));

describe('useGlide', () => {
  it('glides the rows that changed place, each from the place it had', () => {
    show({ order: 'abc' });
    expect(played).toEqual([]);
    show({ order: 'bac' });

    expect(starts()).toEqual({ a: 'translate(0px, -40px)', b: 'translate(0px, 40px)' });
  });

  it('draws the first landed read still, and glides the next one', () => {
    show({ order: 'abc', armed: false });
    show({ order: 'bac' });
    expect(played).toEqual([]);

    show({ order: 'abc' });
    expect(played).toHaveLength(2);
  });

  it('records the places at a paint with the same order, and moves nothing', () => {
    show({ order: 'abc' });
    show({ order: 'abc', above: 2 });
    expect(played).toEqual([]);

    // The next re-rank starts from the places after the two rows came above.
    show({ order: 'bac', above: 2 });
    expect(starts()).toEqual({ a: 'translate(0px, -40px)', b: 'translate(0px, 40px)' });
  });

  it.each([false, true])(
    'does not count what grew above the list as a move (positioned list: %s)',
    (positioned) => {
      show({ order: 'abc', positioned });
      show({ order: 'bac', before: 5, positioned });

      // Five blocks came above in the same paint: `c` kept its rank and stays still.
      expect(starts()).toEqual({ a: 'translate(0px, -40px)', b: 'translate(0px, 40px)' });
    },
  );

  it('draws a changed set still, or glides those that stay, as the caller asks', () => {
    show({ order: 'abc' });
    show({ order: 'bc' });
    expect(played).toEqual([]);

    show({ order: 'dbc', onSetChange: 'survivors' });
    expect(starts()).toEqual({ b: 'translate(0px, -40px)', c: 'translate(0px, -40px)' });
  });

  it('leaves a running glide alone at a paint with the same order', () => {
    show({ order: 'abc' });
    show({ order: 'bac' });
    show({ order: 'bac', above: 1 });

    expect(played).toHaveLength(2);
    expect(played.map(({ animation }) => animation.playState)).toEqual(['running', 'running']);
  });

  it('starts a second glide from where the row is on the screen, and stops the first', () => {
    show({ order: 'abc' });
    show({ order: 'bac' });
    const first = played.splice(0);
    drawnAt = { a: -10, b: 10 };
    show({ order: 'bca' });

    expect(first.map(({ animation }) => animation.playState)).toEqual(['idle', 'idle']);
    expect(starts()).toEqual({
      a: 'translate(0px, -50px)',
      b: 'translate(0px, 10px)',
      c: 'translate(0px, 40px)',
    });
  });

  it('reads no offset from a glide that ended', () => {
    show({ order: 'abc' });
    show({ order: 'bac' });
    played.splice(0).forEach(({ animation }) => (animation.playState = 'finished'));
    drawnAt = { a: -10, b: 10 };
    show({ order: 'abc' });

    expect(starts()).toEqual({ a: 'translate(0px, 40px)', b: 'translate(0px, -40px)' });
  });
});

describe('useGlide, when nobody would see it or nobody wants it', () => {
  it('asks for less motion at the change, not once at load', () => {
    show({ order: 'abc' });
    lessMotion = true;
    show({ order: 'bac' });
    expect(played).toEqual([]);

    // The places were recorded: the next change starts from the truth.
    lessMotion = false;
    show({ order: 'bca' });
    expect(starts()).toEqual({ a: 'translate(0px, -40px)', c: 'translate(0px, 40px)' });
  });

  it('moves nothing in a hidden browser tab, and replays nothing when it is shown again', () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    show({ order: 'abc' });
    show({ order: 'bac' });
    hidden.mockReturnValue(false);
    show({ order: 'bac' });

    expect(played).toEqual([]);
  });

  it('draws the first re-rank still after its panel was hidden', () => {
    show({ order: 'abc' });
    show({ order: 'abc', hidden: true });
    show({ order: 'bac' });
    expect(played).toEqual([]);

    show({ order: 'abc' });
    expect(played).toHaveLength(2);
  });

  it('stops a running glide when the order changes in a hidden panel', () => {
    show({ order: 'abc' });
    show({ order: 'bac' });
    show({ order: 'abc', hidden: true });

    expect(played.map(({ animation }) => animation.playState)).toEqual(['idle', 'idle']);
  });

  it('moves nothing, and does not throw, where the browser has no `animate`', () => {
    Object.assign(HTMLElement.prototype, { animate: undefined });
    show({ order: 'abc' });
    show({ order: 'bac' });

    expect(host.textContent).toBe('');
    expect([...host.querySelectorAll('li')].map((row) => row.dataset.glideId).join('')).toBe('bac');
  });
});
