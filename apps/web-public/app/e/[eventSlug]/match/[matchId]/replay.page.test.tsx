// @vitest-environment jsdom
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  BEAT,
  BOARDS,
  HITS,
  SUMMARY,
  board,
  button,
  click,
  key,
  line,
  listRow,
  lit,
  markup,
  open,
  page,
  picture,
  play,
  sentence,
  small,
  takeSaid,
  text,
  wait,
} from './replay-page.fixtures';

/**
 * A finished bout plays again on its own page (rulings 1950 to 1968; the design's tests 7 and 8), through
 * the real page: the board, the line and the list are one step's at every paint.
 */
vi.mock('../../../../../src/lib/supabase', () => {
  const channel = { on: () => channel, subscribe: () => channel };
  return { supabase: { channel: () => channel, removeChannel: async () => undefined } };
});
vi.mock('../../../../../src/lib/supabase-browser', () => ({
  useRealtimeDisabled: () => false,
  useRealtimeWithFallback: () => null,
}));
vi.mock('../../../../../src/lib/api-url', () => ({ getPublicApiUrl: () => 'https://api.test' }));

describe('while it plays', () => {
  it('the board, the line and the list are the step’s, and the page is as before the press at the end', async () => {
    await open();
    const before = markup();
    expect(board()).toBe('3–2');
    await play();
    expect(picture()).toEqual(['0–0', '0–0', null]);
    for (const [number, score] of BOARDS.entries()) {
      if (number > 0) {
        await wait(BEAT);
        expect(picture()).toEqual([score, score, String(number)]);
        expect(sentence()).toContain(`#${number} · `);
      }
      expect(button('Pause')).toBeDefined();
      expect(button('Play')).toBeUndefined();
      // The winner's line and the status stay; no side is grey.
      expect(page().textContent).toContain('🏆 Léa Fontaine');
      expect(page().textContent).toContain('Completed');
      expect(page().querySelectorAll('.motion-numeral.text-muted')).toHaveLength(0);
      expect(page().querySelectorAll('.motion-numeral[style*="color"]')).toHaveLength(2);
      // The sentence is not said at each hit.
      expect(page().querySelector('[aria-live="polite"]')).toBeNull();
    }
    await wait(BEAT);
    expect(takeSaid()).toEqual(['End of the replay: Léa Fontaine 3, Marc Petit 2']);
    expect(markup()).toBe(before);
    expect(page().querySelectorAll('.motion-numeral.text-muted')).toHaveLength(1);
  });

  it('no paint holds the score of another step', async () => {
    await open();
    const seen: string[] = [];
    const watch = new MutationObserver(() => {
      const now = `${board()} ${small()} #${lit() ?? 0} ${button('Pause') ? 'Pause' : 'Play'}`;
      if (seen.at(-1) !== now) seen.push(now);
    });
    watch.observe(page(), {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    });
    await play();
    await wait(BEAT * 3);
    await click(listRow(5));
    await play();
    await wait(BEAT * 7);
    watch.disconnect();
    const step = (number: number, word: string) =>
      `${BOARDS[number]} ${BOARDS[number]} #${number} ${word}`;
    expect(seen).toEqual([
      ...[0, 1, 2, 3].map((number) => step(number, 'Pause')),
      step(5, 'Play'),
      ...[0, 1, 2, 3, 4, 5].map((number) => step(number, 'Pause')),
      '3–2 3–2 #0 Play',
    ]);
  });

  it('a score that climbs slides; one that goes back to 0 at the press does not', async () => {
    await open();
    await play();
    expect(page().querySelectorAll('.motion-tick-down, .motion-tick-up')).toHaveLength(0);
    await wait(BEAT);
    expect(text('.motion-tick-up')).toBe('2');
  });

  it('a jump back to a lower score is a new count: it does not slide down', async () => {
    await open();
    await play();
    await wait(BEAT * 5);
    await click(listRow(2));
    expect(board()).toBe('1–2');
    expect(page().querySelectorAll('.motion-tick-down, .motion-tick-up')).toHaveLength(0);
  });

  it('goes on in the other language when the reader changes it', async () => {
    await open();
    await play();
    await wait(BEAT * 2);
    await open({}, HITS, SUMMARY, 'fr');
    expect(button('Pause')).toBeDefined();
    await wait(BEAT);
    expect(picture()).toEqual(['1–2', '1–2', '3']);
    await wait(BEAT * 3);
    expect(button('Lecture')).toBeDefined();
    expect(page().textContent).toContain('Fin de la relecture : Léa Fontaine 3, Marc Petit 2');
  });
});

describe('what stops it', () => {
  const playTo = async (number: number) => {
    await open();
    await play();
    await wait(BEAT * number);
    expect(lit()).toBe(String(number));
  };

  it('Pause, and Play goes on from there', async () => {
    await playTo(2);
    await click(button('Pause')!);
    await wait(BEAT * 20);
    expect(picture()).toEqual(['1–2', '1–2', '2']);
    // It stands, so the sentence can be said again.
    expect(page().querySelector('[aria-live="polite"]')).not.toBeNull();
    await play();
    await wait(BEAT);
    expect(lit()).toBe('3');
  });

  it('a press on the line and a tap on the list, each at its hit; never a mouse that passes', async () => {
    await playTo(1);
    const over = (element: Element, type: string, x = 0) =>
      act(
        async () => void element.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x })),
      );
    line().getBoundingClientRect = () => new DOMRect(0, 0, 600, 220);
    await over(listRow(5), 'pointerover');
    await over(line(), 'pointermove', 590);
    await over(listRow(5), 'pointerout');
    expect([picture(), !!button('Pause')]).toEqual([['0–2', '0–2', '1'], true]);

    await over(line(), 'pointerdown', 590);
    expect([picture(), !!button('Play')]).toEqual([['3–2', '3–2', '5'], true]);
    await click(listRow(2));
    expect(picture()).toEqual(['1–2', '1–2', '2']);
    // It stands on hit 2: a mouse that passes does not take the line and the board apart.
    await over(listRow(5), 'pointerover');
    expect(picture()).toEqual(['1–2', '1–2', '2']);
    await play();
    await wait(BEAT);
    expect(picture()).toEqual(['1–2', '1–2', '3']);
  });

  it('a key on the line: the arrows and End go to a hit, Home to the start, and Escape does nothing', async () => {
    await playTo(2);
    await key('Escape');
    expect([lit(), !!button('Pause')]).toEqual(['2', true]);
    await key('ArrowRight');
    expect([picture(), !!button('Play')]).toEqual([['1–2', '1–2', '3'], true]);
    await key('Escape');
    expect(picture()).toEqual(['1–2', '1–2', '3']);
    await key('Home');
    expect(picture()).toEqual(['0–0', '0–0', null]);
    await play();
    await wait(BEAT);
    expect(lit()).toBe('1');
  });

  it('a press on the line while nothing plays lights the hit, and the board keeps the result', async () => {
    await open();
    await key('Home');
    await key('ArrowRight');
    expect([board(), small(), lit()]).toEqual(['3–2', '0–2', '1']);
  });
});
