import type { SupabaseClient } from '@supabase/supabase-js';
import { matchWeaponsOf, type MatchWeapons } from '@myclash/types/seat-weapons';
import { inListChunks, READ_PAGE } from '../../common/postgrest-in-list';
import { readEveryRowById } from '../../common/read-every-row-by-id';

/**
 * The live Match weapons of bouts (the Armoury, rulings 1405, 1418; migration 0325), for the reads
 * that carry a bout's labels: the tablet's summary, the TV payload, the public bout read. A weapon
 * belongs to a team and a Slot number (spec call 1), so a colour swap moves it with its team.
 */

/** Paged by id: a list of bouts can hold more weapons than one page. */
export const MATCH_WEAPONS_SELECT = 'id, match_id, team_id, number, weapon';

export interface WeaponOfBout {
  teamId: string;
  number: number;
  weapon: string;
}

interface Row extends Record<string, unknown> {
  id: string;
  match_id: string;
  team_id: string;
  number: number;
  weapon: string;
}

/** The live weapons of each bout, by bout id; an empty map for no id. A refused page throws. */
export async function matchWeaponsByBout(
  db: SupabaseClient,
  matchIds: readonly string[],
): Promise<Map<string, WeaponOfBout[]>> {
  const byBout = new Map<string, WeaponOfBout[]>();
  for (const piece of inListChunks([...new Set(matchIds)])) {
    const { rows } = await readEveryRowById<Row>((after) => {
      const query = db
        .from('match_weapons')
        .select(MATCH_WEAPONS_SELECT)
        .in('match_id', piece)
        .eq('voided', false)
        .order('id');
      return (after === undefined ? query : query.gt('id', after)).limit(READ_PAGE);
    });
    for (const row of rows) {
      const list = byBout.get(row.match_id) ?? [];
      list.push({ teamId: row.team_id, number: row.number, weapon: row.weapon });
      byBout.set(row.match_id, list);
    }
  }
  return byBout;
}

/** A bout's weapons as the wire's pair, by the team on each colour NOW; null for none. */
export function weaponsBySide(
  rows: readonly WeaponOfBout[],
  sides: { redTeamId: string | null; blueTeamId: string | null },
): MatchWeapons | null {
  const listOf = (teamId: string | null) => {
    const list: (string | null)[] = [];
    for (const row of rows)
      if (teamId !== null && row.teamId === teamId) list[row.number - 1] = row.weapon;
    return Array.from(list, (label) => label ?? null);
  };
  return matchWeaponsOf({ red: listOf(sides.redTeamId), blue: listOf(sides.blueTeamId) });
}
