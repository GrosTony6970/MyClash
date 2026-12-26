import { describe, expect, it } from 'vitest';
import {
  advanceArrivals,
  settleArrivals,
  startArrivals,
  type ArrivalInput,
  type ArrivalMemory,
} from './arrivals';

const list = (ids: string[], more: Partial<ArrivalInput> = {}): ArrivalInput => ({
  identity: 'bout-1',
  ids,
  armed: true,
  ...more,
});

const fresh = (memory: ArrivalMemory) => [...memory.fresh];

describe('advanceArrivals', () => {
  it('starts with nothing fresh', () => {
    const memory = startArrivals(list(['a', 'b']));

    expect(fresh(memory)).toEqual([]);
    expect(memory.beat).toBe(0);
  });

  it('finds nothing fresh while it is not armed', () => {
    const memory = advanceArrivals(
      startArrivals(list(['a'], { armed: false })),
      list(['b', 'a'], { armed: false }),
    );

    expect(fresh(memory)).toEqual([]);
  });

  it('draws the first landed read still: armed turns true with a new row', () => {
    const landed = advanceArrivals(startArrivals(list([], { armed: false })), list(['a']));

    expect(fresh(landed)).toEqual([]);
    expect(landed.beat).toBe(0);
    expect(fresh(advanceArrivals(landed, list(['b', 'a'])))).toEqual(['b']);
  });

  it('finds the row that was not there at the last paint', () => {
    const memory = advanceArrivals(startArrivals(list(['a', 'b'])), list(['c', 'a', 'b']));

    expect(fresh(memory)).toEqual(['c']);
    expect(memory.beat).toBe(1);
  });

  it('finds nothing fresh when the list becomes another list (call N)', () => {
    const entering = advanceArrivals(startArrivals(list(['a'])), list(['b', 'a']));
    const next = advanceArrivals(entering, list(['c', 'b'], { identity: 'bout-2' }));

    expect(fresh(next)).toEqual([]);
  });

  it('empties when it is no longer armed', () => {
    const entering = advanceArrivals(startArrivals(list(['a'])), list(['b', 'a']));

    expect(fresh(advanceArrivals(entering, list(['b', 'a'], { armed: false })))).toEqual([]);
  });

  it('lets three rows enter together, and none of four: a catch-up (call Q)', () => {
    const start = startArrivals(list(['a']));

    expect(fresh(advanceArrivals(start, list(['b', 'c', 'd', 'a'])))).toEqual(['b', 'c', 'd']);
    const caughtUp = advanceArrivals(start, list(['b', 'c', 'd', 'e', 'a']));
    expect(fresh(caughtUp)).toEqual([]);
    expect(caughtUp.beat).toBe(0);
    // The four are known now: the next paint does not find them new.
    expect(fresh(advanceArrivals(caughtUp, list(['f', 'b', 'c', 'd', 'e', 'a'])))).toEqual(['f']);
  });

  it('counts an id listed twice once: a poll and a live event overlap', () => {
    const start = startArrivals(list(['a', 'a']));
    const twice = advanceArrivals(start, list(['b', 'b', 'c', 'c', 'a', 'a']));

    expect(fresh(twice)).toEqual(['b', 'c']);
    expect(advanceArrivals(twice, list(['b', 'c', 'a']))).toBe(twice);
  });

  it('finds an id fresh again when it left and came back', () => {
    const gone = advanceArrivals(startArrivals(list(['a', 'b'])), list(['a']));

    expect(fresh(gone)).toEqual([]);
    expect(fresh(advanceArrivals(gone, list(['a', 'b'])))).toEqual(['b']);
  });

  it('returns the same object for the same ids, in any order, also while a row enters', () => {
    const start = startArrivals(list(['a', 'b']));
    const entering = advanceArrivals(start, list(['c', 'a', 'b']));

    expect(advanceArrivals(start, list(['b', 'a']))).toBe(start);
    expect(advanceArrivals(entering, list(['a', 'b', 'c']))).toBe(entering);
  });
});

describe('a row that is still entering', () => {
  const entering = advanceArrivals(startArrivals(list(['a'])), list(['b', 'a']));

  it('stays fresh when another row arrives, and the timer starts again for both', () => {
    const both = advanceArrivals(entering, list(['c', 'b', 'a']));

    expect(fresh(both)).toEqual(['b', 'c']);
    expect(both.beat).toBe(2);
  });

  it('counts only the new rows for the limit of three', () => {
    const memory = advanceArrivals(entering, list(['c', 'd', 'e', 'b', 'a']));

    expect(fresh(memory)).toEqual(['b', 'c', 'd', 'e']);
  });

  it('finishes when a catch-up lands, and its own timer still ends it', () => {
    const memory = advanceArrivals(entering, list(['c', 'd', 'e', 'f', 'b', 'a']));

    expect(fresh(memory)).toEqual(['b']);
    expect(memory.beat).toBe(entering.beat);
    expect(fresh(settleArrivals(memory, entering.beat))).toEqual([]);
  });

  it('stays fresh when another row leaves, and is not fresh once it left itself', () => {
    expect(fresh(advanceArrivals(entering, list(['b'])))).toEqual(['b']);
    expect(fresh(advanceArrivals(entering, list(['a'])))).toEqual([]);
  });
});

describe('settleArrivals', () => {
  const entering = advanceArrivals(startArrivals(list(['a'])), list(['b', 'a']));

  it('empties the fresh rows', () => {
    expect(fresh(settleArrivals(entering, entering.beat))).toEqual([]);
  });

  it('leaves a newer arrival alone: the timer of an older beat fired late', () => {
    const second = advanceArrivals(entering, list(['c', 'b', 'a']));

    expect(settleArrivals(second, entering.beat)).toBe(second);
  });

  it('returns the same object when it is settled already', () => {
    const settled = settleArrivals(entering, entering.beat);

    expect(settleArrivals(settled, settled.beat)).toBe(settled);
  });
});
