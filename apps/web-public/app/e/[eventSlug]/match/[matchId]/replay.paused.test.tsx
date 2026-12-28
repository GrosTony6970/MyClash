// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BEAT,
  BEST_OF_3,
  ROUNDS,
  ROUND_HITS,
  board,
  button,
  click,
  key,
  lit,
  listRow,
  markup,
  open,
  page,
  play,
  takeSaid,
  wait,
} from './replay-page.fixtures';

/** A replay that stands still, and the way back to the result (the operator's ruling 9 on Task 4). */
vi.mock('../../../../../src/lib/supabase', () => {
  const channel = { on: () => channel, subscribe: () => channel };
  return { supabase: { channel: () => channel, removeChannel: async () => undefined } };
});
vi.mock('../../../../../src/lib/supabase-browser', () => ({
  useRealtimeDisabled: () => false,
  useRealtimeWithFallback: () => null,
}));
vi.mock('../../../../../src/lib/api-url', () => ({ getPublicApiUrl: () => 'https://api.test' }));

/** Its place is kept while it is not there: hidden, so nobody sees it, hears it or goes to it. */
const back = () => {
  const one = button('Back to the result')!;
  return one.classList.contains('invisible') ? null : one;
};
const lock = async () => {
  const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  await act(async () => document.dispatchEvent(new Event('visibilitychange')));
  state.mockRestore();
};
afterEach(() => {
  vi.restoreAllMocks();
});

const openRounds = () => open(ROUNDS, ROUND_HITS, BEST_OF_3);

describe('Back to the result', () => {
  it('is not there before a press, nor while it plays, nor at the end', async () => {
    await open();
    expect(back()).toBeNull();
    await play();
    for (const _ of [0, 1, 2, 3, 4, 5]) {
      expect(back()).toBeNull();
      await wait(BEAT);
    }
    expect(button('Play')).toBeDefined();
    expect(back()).toBeNull();
  });

  it.each([
    ['Pause', () => click(button('Pause')!)],
    ['a tap on a hit', () => click(listRow(2))],
    ['a key on the line', () => key('ArrowRight')],
    ['a round’s button', () => click(button('2')!)],
    ['a phone that locked', lock],
  ])(
    'is there after %s, and brings the whole page back as before the press',
    async (_way, stop) => {
      await openRounds();
      const before = markup();
      await play();
      await wait(BEAT);
      await stop();
      expect(back()).not.toBeNull();
      await wait(BEAT * 20);
      expect(back()).not.toBeNull();

      await click(back()!);
      expect(document.activeElement).toBe(button('Play'));
      // The result is said once, as at the end.
      expect(takeSaid()).toEqual(['End of the replay: Léa Fontaine 2, Marc Petit 1 in rounds']);
      expect(markup()).toBe(before);
      await wait(BEAT * 20);
      expect(markup()).toBe(before);
    },
  );

  it('goes away when Play goes on, and Play starts again after it', async () => {
    await open();
    await play();
    await wait(BEAT * 2);
    await click(button('Pause')!);
    await play();
    expect(back()).toBeNull();
    await click(button('Pause')!);
    await click(back()!);
    await play();
    expect(board()).toBe('0–0');
  });
});

describe('the sentence under the line', () => {
  /** What happened to it, in order: its words changed, or its voice did, from this value. */
  async function heard(what: () => Promise<unknown>) {
    const sentence = page().querySelector('svg[role="img"] + p')!;
    const records: MutationRecord[] = [];
    const watch = new MutationObserver((some) => records.push(...some));
    watch.observe(sentence, {
      attributes: true,
      attributeOldValue: true,
      attributeFilter: ['aria-live'],
      characterData: true,
      childList: true,
      subtree: true,
    });
    await what();
    records.push(...watch.takeRecords());
    watch.disconnect();
    return records.map((one) => (one.type === 'attributes' ? `not ${one.oldValue} now` : 'words'));
  }

  it('changes at the end while it is silent, and has its voice again after that', async () => {
    await open();
    await play();
    await wait(BEAT * 5);
    expect(await heard(() => wait(BEAT))).toEqual(['words', 'not off now']);
  });

  it('is silent when the result comes back by its button', async () => {
    await open();
    await play();
    await wait(BEAT * 2);
    await click(button('Pause')!);
    // Its voice came back with the pause; it goes silent in the very change of the words.
    const all = await heard(() => click(back()!));
    expect(all.at(-1)).toBe('not off now');
    expect(all.slice(0, -1).sort()).toEqual(['not polite now', 'words']);
    expect(page().querySelector('svg[role="img"] + p')!.getAttribute('aria-live')).toBe('polite');
  });
});

describe('a hit that was lit before the press', () => {
  const pass = (type: string) =>
    act(async () => void listRow(4).dispatchEvent(new MouseEvent(type, { bubbles: true })));

  it('is not lit at the end when the mouse has left it', async () => {
    await open();
    await pass('pointerover');
    expect(lit()).toBe('4');
    await play();
    await pass('pointerout');
    await wait(BEAT * 6);
    expect([lit(), !!button('Play')]).toEqual([null, true]);
  });

  it('by a key is lit again at the end: nothing left it', async () => {
    await open();
    await key('End');
    await play();
    await wait(BEAT * 6);
    expect(lit()).toBe('5');
  });
});
