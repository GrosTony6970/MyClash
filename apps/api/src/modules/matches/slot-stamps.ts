import { Logger } from '@nestjs/common';
import type { SlotStamp } from '@myclash/types/lineups';
import { databaseFailed } from '../../common/database-failed';
import type { SupabaseService } from '../supabase/supabase.service';
import type { NamedSide } from './named-side';

/**
 * Who was on the piste when a hit, a card or a protest was entered: the stamps a pad sends, as they
 * are stored (rulings 1180, 1183, 1184). The one owner of their checks, and of a line-up's row.
 *
 * A stamp never refuses an entry: one that names the wrong row, or no number of a team, is cleared
 * (row and number; a line-up's door keeps its number) and logged, and the entry is saved. The one
 * throw is a read that FAILED: read as "an unknown row", it would erase who struck, for good. The pad
 * keeps the entry and sends it again.
 *
 * THE RACE. The organiser's roster save, or a force delete, deletes a member's row between the check
 * below and the entry's insert. The entry's key is checked at commit (0297), so the insert fails
 * 23503 with nothing saved. `insertKeepingWho` inserts again with that one stamp cleared.
 */

type Client = SupabaseService['service'];
type Side = 'red' | 'blue';
type SentStamps = Partial<Record<Side, SlotStamp | null | undefined>>;

const logger = new Logger('SlotStamps');

/** A bout and its two teams; null for a side that is no team. */
export interface StampBout {
  id: string;
  redTeamId: string | null;
  blueTeamId: string | null;
}

/** The stamp columns of a hit (0297). */
export interface HitStamps {
  red_team_slot_id: string | null;
  red_position: number | null;
  blue_team_slot_id: string | null;
  blue_position: number | null;
}

/** The stamps of a hit, checked against the bout's two teams: the columns to write. */
export async function checkedStamps(
  db: Client,
  bout: StampBout,
  sent: SentStamps,
): Promise<HitStamps> {
  const { red, blue } = await checkedSides(db, bout, sent);
  return {
    red_team_slot_id: red?.teamSlotId ?? null,
    red_position: red?.position ?? null,
    blue_team_slot_id: blue?.teamSlotId ?? null,
    blue_position: blue?.position ?? null,
  };
}

/** The stamp columns of a card and of a protest (0297). */
export interface EntryStamp {
  team_slot_id: string | null;
  position: number | null;
}

/**
 * The stamp of the side a card, a protest or a line-up names, a side of the bout (`isSideOfBout`,
 * asked by the door first), checked as a hit's.
 */
export async function checkedEntryStamp(
  db: Client,
  bout: StampBout & { redSideId: string | null },
  named: NamedSide,
  sent: SlotStamp | null | undefined,
): Promise<EntryStamp> {
  const side = named.id === bout.redSideId ? 'red' : 'blue';
  const stamp = (await checkedSides(db, bout, { [side]: sent }))[side];
  return { team_slot_id: stamp?.teamSlotId ?? null, position: stamp?.position ?? null };
}

async function checkedSides(
  db: Client,
  bout: StampBout,
  sent: SentStamps,
): Promise<Record<Side, SlotStamp | null>> {
  const teams = { red: bout.redTeamId, blue: bout.blueTeamId };
  const possible = {
    red: onATeam(bout.id, 'red', teams.red, sent.red),
    blue: onATeam(bout.id, 'blue', teams.blue, sent.blue),
  };
  const teamOf = await teamsOfRows(db, [possible.red, possible.blue]);
  const ofItsTeam = (side: Side) => {
    const stamp = possible[side];
    const rowId = stamp?.teamSlotId;
    if (!stamp || !rowId || teamOf.get(rowId) === teams[side]) return stamp;
    return cleared(bout.id, side, stamp, `not a row of team ${teams[side]}`);
  };
  return { red: ofItsTeam('red'), blue: ofItsTeam('blue') };
}

/** A stamp a team could have: its side is a team, and its number is one (0297). */
function onATeam(
  matchId: string,
  side: Side,
  teamId: string | null,
  stamp: SlotStamp | null | undefined,
): SlotStamp | null {
  if (!stamp) return null;
  // A Fighter's side, a side still empty, or a bout that is gone: each has no team.
  if (teamId === null) return cleared(matchId, side, stamp, 'no team was found on that side');
  if (stamp.position < 1 || stamp.position > 10) {
    return cleared(matchId, side, stamp, 'no number of a team');
  }
  return stamp;
}

/** Each named row's team. A retired row is one: a pad may hold yesterday's roster (ruling 1183). */
export async function teamsOfRows(
  db: Client,
  stamps: Array<SlotStamp | null>,
): Promise<Map<string, string>> {
  const ids = stamps.flatMap((stamp) => stamp?.teamSlotId ?? []);
  if (ids.length === 0) return new Map();
  const { data, error } = await db.from('team_slots').select('id, team_id').in('id', ids);
  if (error) throw databaseFailed('the read of team_slots', error);
  const rows = (data ?? []) as Array<{ id: string; team_id: string }>;
  return new Map(rows.map((row) => [row.id, row.team_id]));
}

/** Ids and a number only: a name never reaches the log. Words that fit a line-up, which keeps its number. */
function cleared(matchId: string, side: Side, stamp: SlotStamp, why: string): null {
  logger.warn(
    `Match ${matchId}: the ${side} stamp is not kept as sent (row ${stamp.teamSlotId}, number ${stamp.position}): ${why}`,
  );
  return null;
}

/** What a stamp loses when the row it names is gone, by the key that says so (0296, 0297). */
const CLEARED = {
  exchanges_red_team_slot_id_fkey: { red_team_slot_id: null, red_position: null },
  exchanges_blue_team_slot_id_fkey: { blue_team_slot_id: null, blue_position: null },
  match_penalties_team_slot_id_fkey: { team_slot_id: null, position: null },
  match_protests_team_slot_id_fkey: { team_slot_id: null, position: null },
  // A line-up keeps its number: the column is never null.
  match_lineups_team_slot_id_fkey: { team_slot_id: null },
} as const;
type StampKey = keyof typeof CLEARED;
export const STAMP_KEYS = Object.keys(CLEARED) as StampKey[];

type DbError = { code?: string | null; message?: string } | null;

/** The stamp's key a 23503 names, or null. PostgREST names a key only in the text. */
export function stampKeyOf(error: DbError): StampKey | null {
  const named = (key: StampKey) => error?.code === '23503' && error.message?.includes(key);
  return STAMP_KEYS.find(named) ?? null;
}

/**
 * Insert an entry, and insert it again with a stamp cleared when the row that stamp names was
 * deleted since the check: once for each stamp. Answers the last insert's own answer, and the stamps
 * it wrote: a caller that inserts again (a hit's next sequence) starts from them.
 */
export async function insertKeepingWho<S extends object, R extends { error: DbError }>(
  insert: (stamps: S) => PromiseLike<R>,
  stamps: S,
  where: string,
): Promise<R & { stamps: S }> {
  let kept = stamps;
  for (;;) {
    const answer = await insert(kept);
    const key = stampKeyOf(answer.error);
    // Cleared already: the same insert again would meet the same answer.
    if (!key || isCleared(kept, key)) return { ...answer, stamps: kept };
    logger.warn(`${where}: the row of a stamp was deleted (${key}): ${JSON.stringify(kept)}`);
    kept = { ...kept, ...CLEARED[key] };
  }
}

const isCleared = (stamps: object, key: StampKey): boolean =>
  Object.keys(CLEARED[key]).every((column) => (stamps as Record<string, unknown>)[column] === null);
