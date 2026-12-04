import type { MessageTree } from '../../message-tree.js';

/**
 * The hall TV's team lines (slice 4b, call 29): the public and admin surfaces carry them, the pad's
 * does not (ruling 1250: the pad shows nothing new).
 */
export const tv = {
  next: 'next: {name}',
  /** After a team's name: "Lyon: swap in 0:12". */
  afterSide: ':',
  swapIn: 'swap in {time}',
  swapInExchange: 'swap in 1 exchange',
  swapInExchanges: 'swap in {n} exchanges',
  swapAt: 'swap at {n}',
  swapNow: 'Swap now',
  survivorTeam: '{taken}/{of} taken',
  out: '{n} of {total} out',
} as const satisfies MessageTree;
