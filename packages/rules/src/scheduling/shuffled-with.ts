import { mulberry32 } from './local-search';

/**
 * A copy of `items` in a Fisher-Yates order of `mulberry32(seed)`: one seed gives one order. The one
 * seeded shuffle: round 1's random team draw, the Team draw, and a pool round drawn at random.
 */
export function shuffledWith<T>(items: readonly T[], seed: number): T[] {
  const order = [...items];
  const rng = mulberry32(seed);
  for (let i = order.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  return order;
}
