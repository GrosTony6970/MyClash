/**
 * How many decimals a standings score has (ruling 1880): the standings compare it at this many, and
 * every table prints this many, so two Fighters who read the same are level. The next key of the
 * ruleset's ranking chain then parts them.
 */
export const SCORE_DECIMALS = 4;

const FACTOR = 10 ** SCORE_DECIMALS;

/** A score as the standings compare it. */
export function roundScore(score: number): number {
  return Math.round(score * FACTOR) / FACTOR;
}

/** A score as a table prints it. */
export function scoreText(score: number): string {
  return score.toFixed(SCORE_DECIMALS);
}
