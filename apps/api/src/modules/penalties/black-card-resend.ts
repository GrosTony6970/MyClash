import { HttpException, Logger } from '@nestjs/common';
import { BLACK_CARD_REASONS } from '@myclash/rulesets';
import { isReplaced } from '../matches/forfeit-replaced';
import { REPAIR_RECORD_COLUMNS } from '../matches/forfeit-side';
import type { MatchForfeitsService } from '../matches/match-forfeits.service';
import type { SupabaseService } from '../supabase/supabase.service';
import type { CardSide } from './card-side';
import { putBackSinceCard } from './taken-back-since-card';

const logger = new Logger('BlackCardResend');

type Client = SupabaseService['service'];
type Row = Record<string, unknown>;
type Actor = { userId?: string; staffAccountId?: string; canOverrideLocked?: boolean };

export interface BlackCardDeps {
  db: Client;
  forfeits: MatchForfeitsService;
  /** The score from the sheet, as a card's first send asks it; a failure is an error. */
  rescore: (bout: { id: string; status: string | null }, causedAt?: string) => Promise<void>;
}

/**
 * The forfeit a black card of this side made on the bout, or null: the live one before one a reserve
 * closed (ruling 1215), as both stand when the Fighter came back on the bout and got a black card.
 */
async function liveCardForfeit(db: Client, matchId: string, side: CardSide): Promise<Row | null> {
  const { data, error } = await db
    .from('match_forfeits')
    // What the repair reads of it: the record goes to `repairCardForfeit` as read.
    .select(REPAIR_RECORD_COLUMNS)
    .eq('match_id', matchId)
    .eq(side.kind === 'team' ? 'forfeiting_team_id' : 'forfeiting_registration_id', side.id)
    .in('reason', BLACK_CARD_REASONS)
    .is('voided_at', null);
  // Read as none, a resend forfeited the bout again over a record a first send left half done.
  if (error) throw new Error(`The forfeit of the black card was not read: ${error.message}`);
  const records = (data ?? []) as unknown as Row[];
  return records.find((record) => !isReplaced(record)) ?? records[0] ?? null;
}

/** A refusal in a log's words: its status, its code when it has one, and its words, which are ours. */
function refusalReason(refusal: HttpException): string {
  const body = refusal.getResponse() as { code?: string };
  return `${refusal.getStatus()} ${body.code ?? 'no code'}, ${refusal.message}`;
}

/**
 * The forfeit of a live black card sent again, a Fighter's (ruling 1207) or a team's: its first
 * send may have saved the card and stopped before its forfeit was whole, and the tablet's resend
 * is the only send left to finish it. A live forfeit of the card is repaired (`repairCardForfeit`,
 * ruling 1208). With none, a bout not completed is forfeited now (`forfeit`), unless a forfeit of
 * the bout (either side, any reason) was taken back, or the bout or a round of it put back in play
 * (ruling 1209), at or after the card was saved (`putBackSinceCard`): that is an organiser's hand,
 * and a resend never undoes it. So:
 * - the first send stopped before its forfeit: no take-back since the card, the resend forfeits;
 * - it stopped between the record and the bout: the resend completes the bout from the record;
 * - it seated a reserve in the Fighter's place, which closed the record (ruling 1215): the resend
 *   leaves the reserve's bout alone;
 * - its forfeit ran and was taken back: the resend leaves the bout as the organiser left it;
 * - a later black card, after an earlier forfeit was taken back before it: that take-back is older
 *   than the later card, so the later card forfeits on its first send and on its resend;
 * - a forfeit made before the card, then taken back after it (the other side's, a withdrawal, an
 *   earlier card's): the bout is back in play by the organiser's hand, so the resend forfeits
 *   nothing either;
 * - the card was given on a finished bout, and the bout reopened after it: the same.
 * Each is safe to repeat: the database allows one live record per bout.
 *
 * Before a forfeit, the score is worked out from the sheet, as the first send does before its own
 * (ruling 1213): that send may have stopped at it, and the bout then reads without the card's
 * points. Not over a live record (its result is stored), a completed bout, or a bout put back in
 * play since: the sheet would end it again over the organiser's hand. Left open, of a best-of bout:
 * the card's points can put a closed round back, and that write sets the mark this resend stops at
 * (`back_in_play_at`). A forfeit that then fails, or that write landing with its answer lost, leaves
 * the next resend to stop for good: a log line, the card on record, and an organiser forfeits by
 * hand.
 *
 * A REFUSAL of the forfeit (an Event over, a lock, a reserve in the Fighter's place, a bout closed
 * meanwhile) is logged and stops nothing: the card is saved, and its resend must be answered, or the
 * pad holds a card the server has (rulings 240, 1210). A fault goes on: a 500, and the pad sends
 * again.
 */
export async function forfeitOnResend(
  deps: BlackCardDeps,
  bout: { id: string; status: string | null; backInPlayAt: string | null },
  card: { side: CardSide; savedAt: string },
  actor: Actor,
  forfeit: () => Promise<void>,
  causedAt?: string,
): Promise<void> {
  const record = await liveCardForfeit(deps.db, bout.id, card.side);
  if (record) return deps.forfeits.repairCardForfeit(record, actor);
  if (bout.status === 'completed') return;
  const stop = await putBackSinceCard(deps.db, bout, card);
  if (stop) {
    logger.log(
      `A resend of the black card of ${card.side.kind} ${card.side.id} saved at ${card.savedAt} forfeits nothing: ${stop}`,
    );
    return;
  }
  await deps.rescore(bout, causedAt);
  try {
    await forfeit();
  } catch (refusal) {
    if (!(refusal instanceof HttpException) || refusal.getStatus() >= 500) throw refusal;
    logger.warn(
      `A resend of a black card on bout ${bout.id} forfeits nothing: ${refusalReason(refusal)}`,
    );
  }
}
