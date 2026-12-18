/** One seeded shuffle (`shuffled-with.ts`): round 1's random team draw, the Team draw, round 2's "at random". */
import { describe, expect, it } from 'vitest';
import { shuffledWith } from './shuffled-with';

describe('shuffledWith', () => {
  it('gives one order per seed, keeps every item, and leaves its input alone', () => {
    const items = ['a', 'b', 'c', 'd', 'e', 'f'];
    const once = shuffledWith(items, 7);
    expect(shuffledWith(items, 7)).toEqual(once);
    expect([...once].sort()).toEqual(items);
    expect(once).not.toEqual(items);
    expect(items).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
  });
});
