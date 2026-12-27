import { describe, expect, it } from 'vitest';
import { largestMatching } from './largest-matching';

/** Who may be with whom, from a list of allowed pairs. */
const only = (pairs: Array<[number, number]>) => (i: number, j: number) =>
  pairs.some(([a, b]) => (a === i && b === j) || (a === j && b === i));

/** The answer by trying every pairing. */
function byTryingAll(left: number[], allowed: (i: number, j: number) => boolean): number {
  if (left.length < 2) return 0;
  const [first, ...others] = left as [number, ...number[]];
  return Math.max(
    byTryingAll(others, allowed),
    ...others
      .filter((second) => allowed(first, second))
      .map(
        (second) =>
          1 +
          byTryingAll(
            others.filter((i) => i !== second),
            allowed,
          ),
      ),
  );
}

describe('largestMatching', () => {
  it('pairs nobody when nobody may be paired, and everybody when all may', () => {
    expect(largestMatching(0, () => true)).toBe(0);
    expect(largestMatching(6, () => false)).toBe(0);
    expect(largestMatching(6, () => true)).toBe(3);
  });

  it('undoes a pair made first to make two', () => {
    // 0-1 is made first, and leaves 2 and 3 alone.
    expect(
      largestMatching(
        4,
        only([
          [0, 1],
          [0, 2],
          [1, 3],
        ]),
      ),
    ).toBe(2);
  });

  it('leaves one out of each odd ring', () => {
    const rings: Array<[number, number]> = [
      [0, 1],
      [1, 2],
      [2, 0],
      [3, 4],
      [4, 5],
      [5, 3],
    ];
    expect(largestMatching(6, only(rings))).toBe(2);
    expect(largestMatching(6, only([...rings, [2, 3]]))).toBe(3);
  });

  it('agrees with trying every pairing, on 3,000 small groups', () => {
    let state = 7;
    const next = () => {
      state = (state * 1103515245 + 12345) % 2147483648;
      return state / 2147483648;
    };
    for (let run = 0; run < 3000; run += 1) {
      const count = 3 + Math.floor(next() * 7);
      const density = 0.15 + next() * 0.5;
      const pairs: Array<[number, number]> = [];
      for (let i = 0; i < count; i += 1) {
        for (let j = i + 1; j < count; j += 1) if (next() < density) pairs.push([i, j]);
      }
      const allowed = only(pairs);
      const everybody = Array.from({ length: count }, (_, i) => i);
      expect(largestMatching(count, allowed), JSON.stringify(pairs)).toBe(
        byTryingAll(everybody, allowed),
      );
    }
  });
});
