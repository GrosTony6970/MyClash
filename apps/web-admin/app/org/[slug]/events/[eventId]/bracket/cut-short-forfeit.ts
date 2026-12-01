import type { ApiFailure } from '@myclash/api-client';
import type { ForfeitingSide } from '../matches/[matchId]/forfeiting-side';

/**
 * A forfeit whose press was answered with a fault, not a refusal: it may be half recorded, with its
 * bout completed and its Fighter not settled (ruling 1212). Pressed again, it repairs itself, and it
 * names the entrant of the press that failed: a reserve may have their place on the card by now, and
 * is not the one who forfeits.
 */
export interface CutShortForfeit {
  side: 'red' | 'blue';
  entrant: ForfeitingSide['body'];
  name: string | null;
}

/** No answer, or a server error: what the press did is not known. */
export const isFault = (failure: ApiFailure): boolean =>
  failure.kind === 'network' || (failure.kind === 'http' && failure.status >= 500);
