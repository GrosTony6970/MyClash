import { sideKey } from '@myclash/types/side-key';
import { unreadable } from '../../common/log-reason';
import { isReplaced } from '../matches/forfeit-replaced';
import type { SupabaseService } from '../supabase/supabase.service';
import type { CardSide } from './card-side';

type Client = SupabaseService['service'];
type Row = Record<string, unknown>;
/** A black card sent again: its side, and the time it was saved. */
type SavedCard = { side: CardSide; savedAt: string };

/**
 * How far before a black card a take-back, or a bout put back in play, still stops the card's resend
 * (rulings 1132, 1209): their time is the app's clock, the card's the database's, and the two can
 * drift apart by a little. A few seconds covers that drift; a minute before the card is an older
 * moment.
 */
export const TAKE_BACK_SKEW_MS = 5_000;

/**
 * Why the resend of a black card forfeits nothing: the bout, or a closed round of
 * it, was put back in play since, with no forfeit to take back (a Reopen, or a correction:
 * `back_in_play_at`, ruling 1209), or a forfeit of it was taken back since (ruling 1111). Null:
 * neither. The one check of both resends, a team's black card and a Fighter's, in the log's words.
 *
 * A round's mark is the bout's: a best-of bout still in play whose closed round a correction put
 * back since the card stops the resend too, and the row cannot tell the two apart. It falls the
 * safe way, as the skew does: the card stays on record, and the organiser forfeits by hand.
 *
 * Asked of a bout not completed, over no live record of the card. Putting a COMPLETED bout back in
 * play voids its live forfeits (`MatchCompletionService.onMatchUncompleted`), so a live one came
 * after; a round put back voids none, and a record still live there is one its send cut short.
 * `backInPlayAt` is read with the bout's status, in one read.
 */
export async function putBackSinceCard(
  db: Client,
  bout: { id: string; backInPlayAt: string | null },
  card: SavedCard,
): Promise<string | null> {
  const sinceMs = Date.parse(card.savedAt) - TAKE_BACK_SKEW_MS;
  const markMs = bout.backInPlayAt === null ? null : Date.parse(bout.backInPlayAt);
  if (markMs !== null && Number.isNaN(markMs)) {
    throw new Error(`Could not read when bout ${bout.id} was last put back in play`);
  }
  if (markMs !== null && markMs >= sinceMs) return `bout ${bout.id} was put back in play since`;
  const since = new Date(sinceMs).toISOString();
  if (!(await takenBackSince(db, bout.id, card.side, since))) return null;
  return `a forfeit of bout ${bout.id} was taken back since`;
}

/**
 * Whether any forfeit of the bout was taken back at or after the card was saved (ruling 1132). Any
 * forfeit counts, of either side and for any reason: a take-back puts the bout back in play, and a
 * resend must not end it again over the organiser's hand (ruling 1111). The take-back of a record
 * whose bout was fought since puts nothing back, and counts too: that bout is over. One a reserve
 * closed (ruling 1215) counts for a card of its own side alone: its take-back puts nothing back in
 * play, so it stops no card of the reserve, but it is the organiser's hand on the Fighter it names,
 * whom they may have put back on the bout. The time of the take-back places it, not the time the forfeit was
 * written: a forfeit made before the card and voided after it counts too, and a forfeit voided before
 * the card belongs to an earlier moment and does not.
 * Two clocks meet here: `voided_at` is the app's, `recorded_at` the database's. A take-back up to
 * `TAKE_BACK_SKEW_MS` before the card still counts, so an app clock a little behind cannot make a
 * resend forfeit the bout over the organiser's hand. The error then falls the safe way: the card
 * stays on record with no forfeit, and the organiser forfeits by hand if a take-back that close was
 * in fact older than the card.
 */
async function takenBackSince(db: Client, matchId: string, side: CardSide, since: string) {
  const { data, error } = await db
    .from('match_forfeits')
    .select('id, replaced_at, forfeiting_registration_id, forfeiting_team_id')
    .eq('match_id', matchId)
    .not('voided_at', 'is', null)
    .gte('voided_at', since);
  // Read as none, a resend forfeited the bout again over an organiser's take-back.
  if (error) throw unreadable('the read of match_forfeits', error);
  return ((data ?? []) as Row[]).some(
    (record) => !isReplaced(record) || forfeitingSideKey(record) === side.id,
  );
}

const forfeitingSideKey = (record: Row): string | null =>
  sideKey(
    record['forfeiting_registration_id'] as string | null,
    record['forfeiting_team_id'] as string | null,
  );
