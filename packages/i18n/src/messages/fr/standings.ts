import type { MessageTree } from '../../message-tree.js';

export const standings = {
  score: 'Score',
  W: 'Victoires',
  L: 'Défaites',
  D: 'Nuls',
  F: 'Forfaits',
  ptsScored: 'Points marqués',
  ptsConceded: 'Points concédés',
  diff: 'Différence',
  doubles: 'Doubles',
  hitsGiven: 'Touches données',
  hitsReceived: 'Touches reçues',
  hitsFor: 'Touches pour',
  hitsAgainst: 'Touches contre',
  hitDiff: 'Différence de touches',
  swissPts: 'Points suisses',
  buchholz: 'Buchholz',
  buchholzCut1: 'Buchholz −1',
  sonnebornBerger: 'Sonneborn-Berger',
  opponentWinPct: '% de victoires des adversaires',
  headToHead: 'Confrontation directe',
} as const satisfies MessageTree;
