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

/**
 * A Pool's level after a round with levels (S2 part 3, decisions 10, 26, 27, 29): the screens say
 * "Upper" and "Lower". The code says tier: "level" already means "tied with the row above" here.
 */
export type PoolTier = 'upper' | 'lower';

/**
 * What the Lower Pools are for (decisions 10, 26): their places only; a number of seats of the
 * next step (round 3, or the bracket's last seeds); or one common table of both levels.
 */
export type WayBack = { way: 'places' } | { way: 'common' } | { way: 'seats'; seats: number };

/** The levels after a round: the Lower level's number (null: everyone else still in), and its way back. */
export interface RoundTiers {
  lower: number | null;
  back: WayBack;
}

/**
 * What happens after a round: how many go on (null: everyone), chosen how. With `tiers`, `goOn` is
 * the Upper level's number and the others still in fight in the Lower Pools.
 */
export interface RoundCut {
  goOn: number | null;
  by: GoOnBy;
  tiers: RoundTiers | null;
}
