import type { MessageTree } from '../../message-tree.js';

/**
 * The words of a finished bout that plays again (rulings 1950 to 1971). The late part of the bout's public page
 * alone loads them: they are not in `surfaces/public.ts`, whose words are in every page of the public site.
 */
export const replay = {
  play: 'Play',
  pause: 'Pause',
  /** While a replay stands still: the board has a score of the past. */
  backToResult: 'Back to the result',
  /** For a screen reader, once, when the page stands on its result again. */
  ended: 'End of the replay: {red} {redScore}, {blue} {blueScore}',
  endedInRounds: 'End of the replay: {red} {redScore}, {blue} {blueScore} in rounds',
  endedInDuels: 'End of the replay: {red} {redScore}, {blue} {blueScore} in duels',
  /** In the place of the line. A duel can be lost and never fought: this says no more than what is there. */
  emptyRound: 'This round has no exchanges.',
  emptyDuel: 'This duel has no exchanges.',
} as const satisfies MessageTree;
