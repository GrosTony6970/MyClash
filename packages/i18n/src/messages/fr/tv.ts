import type { DeepString } from '../../message-tree.js';
import type { tv as enTv } from '../en/tv.js';

// Locked to EN's exact shape: a missing or extra key is a tsc error here.
export const tv = {
  next: 'ensuite : {name}',
  orders: 'Ordres déclarés',
  // A no-break space: French sets one before a colon, and a plain one at a line's start collapses.
  afterSide: ' :',
  swapIn: 'changement dans {time}',
  swapInExchange: 'changement dans 1 échange',
  swapInExchanges: 'changement dans {n} échanges',
  swapAt: 'changement à {n}',
  swapNow: 'Changement maintenant',
  survivorTeam: '{taken}/{of} encaissés',
  out: '{n} sur {total} éliminés',
  topScorer: 'meilleur marqueur {name}, {points}',
  topTwo: 'meilleurs marqueurs {first} et {second}, {points}',
  topTied: '{n} à égalité de meilleur marqueur, {points}',
  duelLost: 'perdu',
} as const satisfies DeepString<typeof enTv>;
