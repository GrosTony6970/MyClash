import { Logger } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { DeclaredOrders, DeclaredPlace } from '@myclash/types/lineups';
import { READ_PAGE } from '../../common/postgrest-in-list';
import type { PageAnswer } from '../../common/read-every-row-by-id';
import { readEveryRowInChunks } from '../../common/read-every-row-in-chunks';
import { lineupNameOf, type LineupSlotEmbed } from '../matches/lineup-name';

/**
 * The one read of a team Match's declared orders (0301): the live rows of `matchIds`, each bout's
 * pair grouped, with the members' names. No account id and no tablet: a pair is public once it is
 * stored (ruling 1252). Every column of the select is read: `id` pages the read.
 */
export const ORDERS_SELECT =
  'id, match_id, team_id, place, position, team_slot_id, client_uuid, recorded_at, team_slots(person_id, persons(given_name, family_name))';

interface OrderRow extends Record<string, unknown> {
  id: string;
  match_id: string;
  team_id: string;
  place: number;
  position: number;
  team_slot_id: string | null;
  client_uuid: string;
  recorded_at: string;
  team_slots: LineupSlotEmbed;
}

const logger = new Logger('DeclaredOrders');

/**
 * Each bout's pair, by bout id; a bout with no pair is not in the map. A piste read can pass every
 * team bout of its piste, so the ids are cut into pieces (`readEveryRowInChunks`), each read page
 * by page. A refused page throws `PageReadFailed`: the caller decides what its reader sees (the
 * door a fault, a summary `'unknown'`).
 */
export async function declaredOrdersOf(
  db: SupabaseClient,
  matchIds: readonly string[],
): Promise<Map<string, DeclaredOrders>> {
  const rows = await readEveryRowInChunks<string, OrderRow>(matchIds, (piece, after) => {
    const query = db
      .from('match_orders')
      .select(ORDERS_SELECT)
      .in('match_id', piece)
      .eq('voided', false)
      .order('id');
    // A to-one embed: PostgREST nests an object, the client's types say an array.
    const page = (after === undefined ? query : query.gt('id', after)).limit(READ_PAGE);
    return page as unknown as PromiseLike<PageAnswer<OrderRow>>;
  });
  const byBout = new Map<string, OrderRow[]>();
  for (const row of rows) byBout.set(row.match_id, [...(byBout.get(row.match_id) ?? []), row]);
  const pairs = new Map<string, DeclaredOrders>();
  for (const [matchId, boutRows] of byBout) {
    const pair = pairOf(matchId, boutRows);
    if (pair) pairs.set(matchId, pair);
  }
  return pairs;
}

/** The pair of one bout's live rows: both teams, each by place. One team alone is a fault. */
function pairOf(matchId: string, rows: OrderRow[]): DeclaredOrders | null {
  const teamIds = [...new Set(rows.map((row) => row.team_id))].sort();
  if (teamIds.length !== 2) {
    // 0301 writes both teams in one statement: a bout holding one is a fault, never half a pair.
    logger.warn(`bout ${matchId} holds live orders of ${teamIds.length} team(s): no pair is sent`);
    return null;
  }
  const [first] = rows;
  return {
    clientUuid: first!.client_uuid,
    recordedAt: new Date(first!.recorded_at).toISOString(),
    teams: teamIds.map((teamId) => ({
      teamId,
      places: rows
        .filter((row) => row.team_id === teamId)
        .sort((a, b) => a.place - b.place)
        .map(placeOf),
    })),
  };
}

const placeOf = (row: OrderRow): DeclaredPlace => ({
  position: row.position,
  teamSlotId: row.team_slot_id,
  ...lineupNameOf(row.team_slots),
});
