import { Logger } from '@nestjs/common';
import { logReason } from '../../common/log-reason';
import { captureApiException } from '../../common/observability/sentry';

const logger = new Logger('RescoreAfterSave');

/**
 * The bout's score after a correction that has LANDED: a hit's void, its restore, its edit, a card's
 * void, a colour swap, an edit's put-back. Never throws (ruling 1155's shape): a score that cannot
 * be read again is logged and reported under `door`, and the door answers as its own save did.
 * An error would be answered by a second press, and none of them is safe to press again: the pad's
 * next undo takes the hit BEFORE the one meant, a swap swaps back, an edit or a restore is refused
 * with the score still old, and a black card's settle never runs. A bout in play is scored from its
 * sheet by its next hit or End. A FINISHED bout takes neither: it keeps its old score and winner, and
 * the winner stays in the next slot, until another correction or a Reopen.
 *
 * A new hit and a new card do not come here: their resend scores again (by `client_uuid`), so a
 * fault there is a 500 the pad sends again.
 */
export async function rescoreAfterSave(
  matchId: string,
  door: string,
  rescore: () => Promise<unknown>,
): Promise<void> {
  try {
    await rescore();
  } catch (err) {
    logger.error(`Match ${matchId} was not scored again (${door}): ${logReason(err)}`);
    captureApiException(err, { door });
  }
}
