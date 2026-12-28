import type { MessageTree } from '../../message-tree.js';

/**
 * The words of a finished bout that plays again, and of its picture (rulings 1950 to 1971). The late part of the bout's public page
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
  /** The button of the picture says which of the two the browser can do. */
  sharePicture: 'Share the picture',
  savePicture: 'Save the picture',
  pictureSaved: 'Saved',
  pictureNotSaved: 'Picture not saved',
  /**
   * On the picture. A sentence speaks of the winner's bout, and never of a card, a double, a forfeit or a fault of the one
   * who lost (ruling 1959). A line break is one of the picture; each line fills its width, so keep them short and even.
   */
  story: {
    comeback: 'From {from}\ndown\nto {to}',
    comebackInRounds: 'From {from}\ndown to {to}\nin rounds',
    comebackInDuels: 'From {from}\ndown to {to}\nin duels',
    lastHit: 'Won on\nthe last hit',
    /** Three at least: there is no singular. */
    leadChanges: 'The lead\nchanged\n{count} times',
    aheadFromStart: 'Ahead from\nthe first hit',
  },
  /** Under a score that does not say who won. */
  winner: 'Winner: {name}',
  draw: 'Draw',
  /** They go on from the score: "2–1 / in rounds". */
  inRounds: 'in rounds',
  inDuels: 'in duels',
  duel: 'Duel {number}',
  /** "Round 3: 3–0", "Duel 2: 0–2". */
  roundScore: '{round}: {score}',
} as const satisfies MessageTree;
