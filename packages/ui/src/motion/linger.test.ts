import { describe, expect, it } from 'vitest';
import { advanceLinger, dropLeaving, type LingerMemory } from './linger';

interface Card {
  id: string;
  score: number;
}

const card = (id: string, score = 0): Card => ({ id, score });
const [a, b, c, d, e] = ['a', 'b', 'c', 'd', 'e'].map((id) => card(id)) as [
  Card,
  Card,
  Card,
  Card,
  Card,
];

const advance = (memory: LingerMemory<Card> | null, items: Card[], armed = true) =>
  advanceLinger(memory, { items, idOf: (item) => item.id, armed });

/** What is on the screen, in order; `b-` is a card that is leaving. */
const shown = (memory: LingerMemory<Card>) =>
  memory.shown.map(({ item, leaving }) => (leaving ? `${item.id}-` : item.id));

describe('advanceLinger', () => {
  it('shows the items while it is not armed, and nobody leaves', () => {
    const memory = advance(advance(null, [a, b], false), [a], false);

    expect(shown(memory)).toEqual(['a']);
    expect(memory.beat).toBe(0);
  });

  it('draws the first landed read still: armed turns true with a card gone (call O)', () => {
    const landed = advance(advance(null, [a, b], false), [a]);

    expect(shown(landed)).toEqual(['a']);
    expect(landed.beat).toBe(0);
  });

  it('keeps a card that left, in its old place', () => {
    const last = advance(advance(null, [a, b]), [a]);
    expect(shown(last)).toEqual(['a', 'b-']);
    expect(last.beat).toBe(1);

    expect(shown(advance(advance(null, [a, b, c]), [b, c]))).toEqual(['a-', 'b', 'c']);
    expect(shown(advance(advance(null, [a, b, c, d]), [a, d]))).toEqual(['a', 'b-', 'c-', 'd']);
    // The card before it moved: it stays behind the card it followed.
    expect(shown(advance(advance(null, [a, b, c]), [c, a]))).toEqual(['c', 'a', 'b-']);
  });

  it('keeps nobody when a new card arrives at the same paint (ruling 1820)', () => {
    const replaced = advance(advance(null, [a, b, c]), [d, b, c]);

    expect(shown(replaced)).toEqual(['d', 'b', 'c']);
    expect(replaced.beat).toBe(0);
  });

  it('drops a card that is leaving when a new card arrives (ruling 1820)', () => {
    const leaving = advance(advance(null, [a, b, c]), [b, c]);
    const joined = advance(leaving, [b, c, d]);

    expect(shown(joined)).toEqual(['b', 'c', 'd']);
    expect(dropLeaving(joined, leaving.beat)).toBe(joined);
  });

  it('does not take a card that comes back for a new one', () => {
    const leaving = advance(advance(null, [a, b, c]), [b, c]);

    expect(shown(advance(leaving, [a, c]))).toEqual(['a', 'b-', 'c']);
  });

  it('keeps the last card of a list', () => {
    expect(shown(advance(advance(null, [a]), []))).toEqual(['a-']);
  });

  it('shows a card that comes back while it leaves as present, once', () => {
    const back = advance(advance(advance(null, [a, b]), [a]), [a, b]);

    expect(shown(back)).toEqual(['a', 'b']);
    expect(dropLeaving(back, back.beat)).toBe(back);
  });

  it('lets three leave together, and none of four linger (call Q)', () => {
    const all = advance(null, [a, b, c, d, e]);

    expect(shown(advance(all, [d, e]))).toEqual(['a-', 'b-', 'c-', 'd', 'e']);
    expect(shown(advance(all, [e]))).toEqual(['e']);
    expect(advance(all, [e]).beat).toBe(0);
  });

  it('lets a card that is leaving finish when others leave', () => {
    const first = advance(advance(null, [a, b, c]), [a, b]);
    const second = advance(first, [a]);
    expect(shown(second)).toEqual(['a', 'b-', 'c-']);
    expect(second.beat).toBe(2);

    const many = advance(advance(null, [a, b, c, d, e]), [a, b, c, d]);
    const emptied = advance(many, []);
    expect(shown(emptied)).toEqual(['e-']);
    expect(emptied.beat).toBe(many.beat);
  });

  it('shows an id listed twice once: a poll and a live event overlap', () => {
    const twice = advance(null, [a, a, b]);

    expect(shown(twice)).toEqual(['a', 'b']);
    expect(advance(twice, [a, a, b])).toBe(twice);
    expect(shown(advance(twice, [b, b]))).toEqual(['a-', 'b']);
  });

  it('shows the new content of a card under the same id', () => {
    const memory = advance(advance(null, [a, b]), [card('a', 5), b]);

    expect(memory.shown.map(({ item }) => item.score)).toEqual([5, 0]);
    expect(memory.beat).toBe(0);
  });

  it('keeps the last content of a card that leaves', () => {
    const memory = advance(advance(advance(null, [a, b]), [a, card('b', 5)]), [a]);

    expect(memory.shown[1]).toEqual({ item: card('b', 5), leaving: true });
  });

  it('returns the same object for the same items, also while a card leaves', () => {
    const still = advance(null, [a, b]);
    const leaving = advance(still, [a]);

    expect(advance(still, [a, b])).toBe(still);
    expect(advance(leaving, [a])).toBe(leaving);
  });

  it('follows a new order', () => {
    expect(shown(advance(advance(null, [a, b]), [b, a]))).toEqual(['b', 'a']);
  });

  it('drops those that leave when it is no longer armed', () => {
    expect(shown(advance(advance(advance(null, [a, b]), [a]), [a], false))).toEqual(['a']);
  });
});

describe('dropLeaving', () => {
  const leaving = advance(advance(null, [a, b, c]), [a, b]);

  it('removes the cards that leave', () => {
    const dropped = dropLeaving(leaving, leaving.beat);

    expect(shown(dropped)).toEqual(['a', 'b']);
    expect(advance(dropped, [a, b])).toBe(dropped);
  });

  it('leaves a newer departure alone: the timer of an older beat fired late', () => {
    const second = advance(leaving, [a]);

    expect(dropLeaving(second, leaving.beat)).toBe(second);
  });
});
