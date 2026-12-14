import type { SupabaseClient } from '@supabase/supabase-js';
import type { Exchange } from '@myclash/rulesets';
import { readEveryRowOfListOrFault } from '../../common/read-every-row-in-chunks';

/**
 * The hits that count of the bouts `matchIds`, by bout: what the Pool and the Swiss standings read
 * the score formula, the hits and the doubles from. Every one: a Tournament of 40 Fighters has more
 * than the 1000 rows PostgREST answers at once, and it says nothing of the ones it leaves out.
 *
 * `computeAggregates` reads only the fields selected here, so each is a minimal `Exchange`.
 */
export async function hitsByMatch(
  db: SupabaseClient,
  matchIds: readonly string[],
): Promise<Map<string, Exchange[]>> {
  const rows = await readEveryRowOfListOrFault('the read of exchanges', matchIds, (piece) =>
    db
      .from('exchanges')
      .select(
        'id, match_id, type, first_striker_color, first_strike_value, afterblow_value, voided',
      )
      .in('match_id', piece)
      .eq('voided', false),
  );
  const byMatch = new Map<string, Exchange[]>();
  for (const row of rows) {
    const hit = {
      type: row['type'],
      firstStrikerColor: row['first_striker_color'],
      firstStrikeValue: row['first_strike_value'],
      afterblowValue: row['afterblow_value'],
      voided: row['voided'],
    } as unknown as Exchange;
    const matchId = row['match_id'] as string;
    const held = byMatch.get(matchId);
    if (held) held.push(hit);
    else byMatch.set(matchId, [hit]);
  }
  return byMatch;
}
