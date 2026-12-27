// @vitest-environment jsdom
import { createTranslator, messages } from '@myclash/i18n';
import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DrawnSide } from './sides';
import { SoloScene } from './SoloScene';

/**
 * The text of a Fighter's own step comes with an answer that the TV asked for at the press. So it can
 * land before the numbers have risen, or when the hall reads them already.
 */
const ANNA: DrawnSide = {
  color: 'red',
  given: 'Anna',
  family: 'Verdier',
  size: 'hero',
  initials: 'AV',
  photoUrl: null,
  colour: null,
  club: { name: 'Salle des Trois Lames', logoUrl: null },
  text: null,
  numbers: [{ key: 'medals', value: '5' }],
  members: null,
  tint: '#ef4444',
};
const WITH_TEXT = { ...ANNA, text: 'Left-handed.' };
const t = createTranslator(messages.en);

let root: Root;
let host: HTMLDivElement;
let lessMotion: boolean;

beforeEach(() => {
  vi.useFakeTimers();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  lessMotion = false;
  vi.stubGlobal('matchMedia', () => ({ matches: lessMotion }));
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const show = (side: DrawnSide, more: Partial<ComponentProps<typeof SoloScene>> = {}) =>
  act(() => root.render(<SoloScene side={side} photoOnLeft moves textMoves t={t} {...more} />));
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
/** The lines under the name and the school, from the top. */
const lines = () => [...host.querySelectorAll('p')].slice(2).map((p) => p.textContent);
const NUMBERS = ['5', 'Medals'];
const lineOf = (word: string) =>
  [...host.querySelectorAll('p')].find((p) => p.textContent === word)!.parentElement!;

describe('where the text stands', () => {
  it('is above the numbers when it is there at the press', () => {
    show(WITH_TEXT);
    wait(5_000);
    expect(lines()).toEqual(['Left-handed.', ...NUMBERS]);
  });

  it('is above them too when it lands before they rise', () => {
    show(ANNA);
    wait(400);
    show(WITH_TEXT);
    expect(lines()).toEqual(['Left-handed.', ...NUMBERS]);
  });

  it('is under them when the hall reads them already, and stays there when it is replaced', () => {
    show(ANNA);
    wait(430);
    show(WITH_TEXT);
    expect(lines()).toEqual([...NUMBERS, 'Left-handed.']);
    show({ ...ANNA, text: 'Champion.' });
    expect(lines()).toEqual([...NUMBERS, 'Champion.']);
  });

  it('is under them from the first moment where nothing moves', () => {
    lessMotion = true;
    show(ANNA);
    wait(1);
    show(WITH_TEXT);
    expect(lines()).toEqual([...NUMBERS, 'Left-handed.']);
  });

  it('is above numbers that land with it, however late', () => {
    show({ ...ANNA, numbers: [] });
    wait(5_000);
    show(WITH_TEXT);
    expect(lines()).toEqual(['Left-handed.', ...NUMBERS]);
  });
});

describe('what moves', () => {
  it('rises with the step, and is still when it only changed', () => {
    show(ANNA);
    wait(430);
    show(WITH_TEXT);
    expect(lineOf('Left-handed.').className).toContain('motion-present-rise');
    show(ANNA);
    show(WITH_TEXT, { textMoves: false });
    expect(lineOf('Left-handed.').className).not.toContain('motion-present-rise');
  });

  // The next question for the text can be answered in the middle of a step's movement.
  it('a line keeps the movement it came with', () => {
    show(WITH_TEXT);
    const rising = lineOf('Left-handed.');
    show(WITH_TEXT, { textMoves: false });
    expect(lineOf('Left-handed.')).toBe(rising);
    expect(rising.className).toContain('motion-present-rise');
    show(WITH_TEXT, { moves: false });
    expect(lineOf('Medals').className).toContain('motion-present-rise');
  });
});
