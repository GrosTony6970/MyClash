import { boardOf } from '@myclash/types/screen-board';
import type { ScheduleMatch } from './types';

/**
 * Her side's figure and the other side's, for a bout of her schedule (slice 6, call 37): a duel
 * bout's duels won, any other bout's scores (`boardOf`, the one owner). Her side first, whichever
 * colour she fought on.
 */
export function ownBoardOf(match: ScheduleMatch): { mine: number; theirs: number } {
  const { red, blue } = boardOf(match);
  return match.isRed ? { mine: red, theirs: blue } : { mine: blue, theirs: red };
}
