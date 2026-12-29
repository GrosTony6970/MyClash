import type { MessageTree } from '../../message-tree.js';

// A standings column's title, per stat (`standingsColumnLabel` of packages/ui, O20). Read as
// `common.standings`: its own file only to keep `common.ts` under its size budget.
export const standings = {
  score: 'Score',
  W: 'Wins',
  L: 'Losses',
  D: 'Draws',
  F: 'Forfeits',
  ptsScored: 'Points scored',
  ptsConceded: 'Points conceded',
  diff: 'Differential',
  doubles: 'Doubles',
  hitsGiven: 'Hits given',
  hitsReceived: 'Hits received',
  hitsFor: 'Hits for',
  hitsAgainst: 'Hits against',
  hitDiff: 'Hit difference',
  winsPerBout: 'Wins per bout',
  swissPts: 'Swiss points',
  buchholz: 'Buchholz',
  buchholzCut1: 'Buchholz −1',
  sonnebornBerger: 'Sonneborn-Berger',
  opponentWinPct: "Opponents' win %",
  headToHead: 'Head-to-head',
} as const satisfies MessageTree;
