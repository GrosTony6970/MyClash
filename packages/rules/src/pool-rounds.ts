/**
 * The words of a Tournament's pool rounds (S2 part 2): how many rounds, who goes on after a round
 * and how, and which ranking card orders the Fighters over the rounds. Types only: the ranking over
 * the rounds and the rule of who goes on are written in these words in this package, which may
 * import nothing, so the words live here. `@myclash/types/tournament-format` hands them on with the
 * format that holds them.
 */

/** A Tournament has one, two or three pool rounds (decisions 13, 14). */
export type PoolRound = 1 | 2 | 3;

/**
 * How the Fighters who go on are chosen (decisions 9, 24): the best of all the Pools together, or
 * every winner, then every second, and so on. The bracket page's two words.
 */
export type GoOnBy = 'overall' | 'by-pool-place';

/**
 * The ranking card (decisions 12, 25, 38): the last round alone, or the average of a Fighter's
 * rounds with going further first, or the average alone.
 */
export type RankingCard = 'last-round' | 'stage-first' | 'score-first';

/** What happens after a round: how many go on (null: everyone), chosen how. */
export interface RoundCut {
  goOn: number | null;
  by: GoOnBy;
}
