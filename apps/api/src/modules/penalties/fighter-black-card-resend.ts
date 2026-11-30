import { HttpException, Logger } from '@nestjs/common';
import { logReason } from '../../common/log-reason';
import type { SupabaseService } from '../supabase/supabase.service';
import { takenBackSinceCard } from './taken-back-since-card';

const logger = new Logger('FighterBlackCard');

/**
 * A Fighter's live black card sent again (ruling 1207): its first send may have saved the card and
 * stopped before its forfeit, and the tablet's resend is the only send left to write it.
 *
 * Never twice: `forfeit` (the forfeit door) answers the live record a bout already holds, and the
 * database allows one per bout. Never over a take-back made at or after the card (ruling 1111, the
 * team resend's own check). A bout already completed forfeits nothing, as on the first send.
 *
 * A REFUSAL of the forfeit (an Event over, a lock, a reserve in the Fighter's place, a bout closed
 * meanwhile) stops nothing: the card is saved, and its resend must be answered, or the pad holds a
 * card the server has (ruling 240). A fault goes on: a 500, and the pad sends again.
 */
export async function forfeitOnResend(
  db: SupabaseService['service'],
  bout: { id: string; status: string | null },
  card: { registrationId: string; savedAt: string },
  forfeit: () => Promise<void>,
): Promise<void> {
  if (bout.status === 'completed') return;
  if (await takenBackSinceCard(db, bout.id, card.savedAt)) {
    logger.log(
      `A resend of the black card of registration ${card.registrationId} saved at ${card.savedAt} forfeits nothing: a forfeit of bout ${bout.id} was taken back since`,
    );
    return;
  }
  try {
    await forfeit();
  } catch (refusal) {
    if (!(refusal instanceof HttpException) || refusal.getStatus() >= 500) throw refusal;
    logger.warn(
      `A resend of a black card on bout ${bout.id} forfeits nothing: ${logReason(refusal)}`,
    );
  }
}
