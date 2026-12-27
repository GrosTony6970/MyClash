import type { MessageTree } from '../../message-tree.js';

/**
 * The hall TV's team lines (slice 4b, call 29): the public site and the organiser site load them, the pad
 * does not (ruling 1250: the pad shows nothing new).
 */
export const tv = {
  next: 'next: {name}',
  /** Under the clock before the Start (slice 5, ruling 1252), over one line per team. */
  orders: 'Declared orders',
  /** After a team's name: "Lyon: swap in 0:12". */
  afterSide: ':',
  swapIn: 'swap in {time}',
  swapInExchange: 'swap in 1 exchange',
  swapInExchanges: 'swap in {n} exchanges',
  swapAt: 'swap at {n}',
  swapNow: 'Swap now',
  survivorTeam: '{taken}/{of} taken',
  out: '{n} of {total} out',
  /** Under the verdict, one line per team (ruling 1250): over the whole Match. */
  topScorer: 'top scorer {name}, {points}',
  topTwo: 'top scorers {first} and {second}, {points}',
  topTied: '{n} tied for top scorer, {points}',
  /** Beside the team that lost a duel by "Duel lost" (ruling 1243), in the duel strip. */
  duelLost: 'lost',
  /**
   * The presentation of the two Fighters of a final (ruling 1824). The public profile and the bout's
   * head-to-head read these words here too: one word, one place, on every public page.
   */
  presentation: {
    versus: 'VS',
    boutsWon: 'Bouts won in this Tournament',
    hemaRank: 'HEMA Ratings rank',
    medals: 'Medals',
    winRate: 'Win rate',
    met: 'They have met {count} times',
    metOnce: 'They have met once',
    wins: '{nameA} {winsA} · {nameB} {winsB}',
  },
} as const satisfies MessageTree;
