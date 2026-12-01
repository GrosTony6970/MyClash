import { BLACK_CARD_REASONS } from '@myclash/rulesets';
import { unreadable } from '../../common/log-reason';
import { hasLeftItsBout, isReplaced, SIDES_OF_ITS_BOUT } from '../matches/forfeit-replaced';
import { REPAIR_RECORD_COLUMNS } from '../matches/forfeit-side';
import type { SupabaseService } from '../supabase/supabase.service';
import type { CardSide } from './card-side';

type Client = SupabaseService['service'];
type Row = Record<string, unknown>;

/** What both readers need of it: a repair's columns, and the sides of its bout now. */
export const BLACK_CARD_RECORD_COLUMNS = `${REPAIR_RECORD_COLUMNS}, ${SIDES_OF_ITS_BOUT}`;

/**
 * The forfeit a black card of this side made on the bout, or null: what its resend repairs and its
 * undo takes back. The live one. Else one a reserve closed (ruling 1215), but only while the
 * Fighter is off the bout: Paul's black card closed by Chloé, then Paul put back on the bout by the
 * organiser and given a black card there. That card made no record yet, and the closed one is not
 * its own: read as its own, the card's resend forfeited nothing, for good, and its undo was refused.
 *
 * Read as none, a resend forfeited the bout again over a record a first send left half done.
 */
export async function blackCardRecord(
  db: Client,
  matchId: string,
  side: CardSide,
): Promise<Row | null> {
  const { data, error } = await db
    .from('match_forfeits')
    .select(BLACK_CARD_RECORD_COLUMNS)
    .eq('match_id', matchId)
    .eq(side.kind === 'team' ? 'forfeiting_team_id' : 'forfeiting_registration_id', side.id)
    .in('reason', BLACK_CARD_REASONS)
    .is('voided_at', null);
  if (error) throw unreadable('the read of match_forfeits', error);
  const records = (data ?? []) as unknown as Row[];
  return records.find((record) => !isReplaced(record)) ?? records.find(hasLeftItsBout) ?? null;
}
