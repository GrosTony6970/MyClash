/**
 * How equal Pools are in rating: the spread of their averages. One owner for the search's cost, the
 * finish of a draw and the report. Pure.
 */
import type { Fighter } from './snake-seeding';

export const meanOf = (values: readonly number[]): number =>
  values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;

/** The mean of the squared distances to the mean. */
export function varianceOf(values: readonly number[]): number {
  const mean = meanOf(values);
  return meanOf(values.map((value) => (value - mean) ** 2));
}

/**
 * A Pool's average rating. One with nobody rated stands at the field's average: it is not known to be
 * weak. It counted as zero, the furthest there is, so one such Pool outweighed every other concern.
 */
export const poolMean = (sum: number, rated: number, field: number): number =>
  rated === 0 ? field : sum / rated;

/** The spread of the Pools' average ratings, in rating points squared. */
export function ratingSpread(pools: ReadonlyArray<readonly Fighter[]>): number {
  const ratings = pools.map((pool) =>
    pool.flatMap((f) => (f.skillRating === null ? [] : [f.skillRating])),
  );
  const field = meanOf(ratings.flat());
  return varianceOf(ratings.map((own) => (own.length === 0 ? field : meanOf(own))));
}
