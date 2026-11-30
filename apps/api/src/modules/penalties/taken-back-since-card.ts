import type { SupabaseService } from '../supabase/supabase.service';

type Client = SupabaseService['service'];

/**
 * How far before a black card a take-back still stops the card's resend (ruling 1132): the
 * take-back's time is the app's clock, the card's the database's, and the two can drift apart by a
 * little. A few seconds covers that drift; a take-back a minute before the card is an older moment.
 */
export const TAKE_BACK_SKEW_MS = 5_000;

/**
 * Whether any forfeit of the bout was taken back at or after the card was saved (ruling 1132).
 * The one check of both resends, a team's black card and a Fighter's (ruling 1207). Any forfeit
 * counts, of either side and for any reason: a take-back puts the bout back in play, and a resend
 * must not end it again over the organiser's hand (ruling 1111). The time of the take-back places it, not the time the forfeit
 * was written: a forfeit made before the card and voided after it counts too, and a forfeit voided
 * before the card belongs to an earlier moment and does not. Two clocks meet here: `voided_at` is
 * the app's, `recorded_at` the database's. A take-back up to `TAKE_BACK_SKEW_MS` before the card
 * still counts, so an app clock a little behind cannot make a resend forfeit the bout over the
 * organiser's hand. The error then falls the safe way: the card stays on record with no forfeit,
 * and the organiser forfeits by hand if a take-back that close was in fact older than the card.
 */
export async function takenBackSinceCard(db: Client, matchId: string, savedAt: string) {
  const since = new Date(Date.parse(savedAt) - TAKE_BACK_SKEW_MS).toISOString();
  const { data, error } = await db
    .from('match_forfeits')
    .select('id')
    .eq('match_id', matchId)
    .not('voided_at', 'is', null)
    .gte('voided_at', since)
    .limit(1);
  // Read as none, a resend forfeited the bout again over an organiser's take-back.
  if (error) throw new Error(`The taken-back forfeits of the bout were not read: ${error.message}`);
  return (data ?? []).length > 0;
}
