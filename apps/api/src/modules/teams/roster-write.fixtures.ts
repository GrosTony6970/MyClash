import { isSameRoster } from '@myclash/types/team-view';
import type { ChainResult } from '../../common/testing/supabase-chain';

/**
 * `replace_team_members` played on seeded rows, as 0342 last defines it: its refusals, in its order
 * and with its words, then 0304's writes (the roster, the frozen ratings, the acceptances). The real
 * function is held by the cascade probe (`scripts/lib/team-roster-*.mjs`).
 */

type Row = Record<string, unknown>;

export interface Member {
  person_id: string;
  position: number | null;
  is_captain?: boolean;
}

export interface RosterTables {
  tournaments: Row[];
  teams: Row[];
  persons: Row[];
  ratings: Row[];
  exceptions: Row[];
}

const liveOf = (team: Row) =>
  ((team['team_slots'] ?? []) as (Member & { retired_at: string | null })[]).filter(
    (slot) => slot.retired_at === null && slot.person_id !== null,
  );

const rosterOf = (size: number, members: readonly Member[]) => ({
  size,
  members: members.map((m) => ({
    personId: m.person_id,
    position: m.position,
    captain: m.is_captain ?? false,
  })),
});

/** `team_roster_is` (0342): the size and the members, as a set; no size or no list is no roster. */
export const rosterIs = (team: Row, size?: number | null, members?: readonly Member[] | null) =>
  typeof size === 'number' &&
  Array.isArray(members) &&
  isSameRoster(rosterOf(team['size'] as number, liveOf(team)), rosterOf(size, members));

export const refused = (message: string, detail: Row): ChainResult => ({
  data: null,
  error: { code: '23514', message, details: JSON.stringify(detail), hint: null } as never,
});

/** What Postgres itself refuses, in its words. */
export const violates = (code: string, message: string): ChainResult => ({
  data: null,
  error: { code, message, details: null, hint: null } as never,
});

/** 0281's column and check on a team's size. */
export const sizeRefusal = (size: unknown): ChainResult | null => {
  if (typeof size !== 'number') {
    return violates(
      '23502',
      'null value in column "size" of relation "teams" violates not-null constraint',
    );
  }
  return size >= 1 && size <= 10
    ? null
    : violates(
        '23514',
        'new row for relation "teams" violates check constraint "teams_size_range"',
      );
};

/**
 * What the write meets once every refusal of its own has passed: the size, one Captain (0281), and the
 * key of the note a new row writes (0311). `deleted_meanwhile` on a Person's row: the check still sees
 * them, and their delete commits before the row is written.
 */
function writeRefusal(team: Row, args: Row, tables: RosterTables): ChainResult | null {
  const members = args['p_members'] as Member[];
  const size = sizeRefusal(args['p_size']);
  if (size) return size;
  if (members.filter((m) => m.is_captain).length > 1) {
    return violates(
      '23505',
      'duplicate key value violates unique constraint "team_slots_one_captain"',
    );
  }
  const stays = (m: Member) =>
    liveOf(team).some((s) => s.person_id === m.person_id && s.position === m.position);
  const gone = tables.persons.filter((row) => row['deleted_meanwhile']).map((row) => row['id']);
  return members.some((m) => !stays(m) && gone.includes(m.person_id))
    ? violates(
        '23503',
        'insert or update on table "bout_name_arrivals" violates foreign key constraint "bout_name_arrivals_person_id_fkey"',
      )
    : null;
}

/** A named Person who is no more, or is of another Event than the Tournament's. */
function strangerRefusal(team: Row, members: Member[], tables: RosterTables): ChainResult | null {
  const rowOf = (m: Member) => tables.persons.find((p) => p['id'] === m.person_id);
  const gone = members.find((m) => !rowOf(m));
  if (gone) return refused('team_member_gone: no longer exists', { personId: gone.person_id });
  const event = tables.tournaments.find((t) => t['id'] === team['tournament_id'])!['event_id'];
  const other = members.find((m) => rowOf(m)!['event_id'] !== event);
  return other
    ? refused('team_member_of_event: of another Event', { personId: other.person_id })
    : null;
}

/** The first refusal of the function for this call, or null. */
function refusalOf(team: Row, args: Row, tables: RosterTables): ChainResult | null {
  const members = args['p_members'] as Member[];
  const size = args['p_size'] as number;
  const expected = args['p_expected'] as
    { size?: number | null; members?: Member[] | null } | null | undefined;
  if (
    expected &&
    !rosterIs(team, expected.size, expected.members) &&
    !rosterIs(team, size, members)
  ) {
    return refused('team_changed: the roster is not the one the caller read', {
      teamId: team['id'],
    });
  }
  const stranger = strangerRefusal(team, members, tables);
  if (stranger) return stranger;
  const above = members.find((m) => m.position !== null && m.position > size);
  if (above) {
    const { position, person_id: personId } = above;
    return refused('team_seat_above_size: above the size', { position, personId, size });
  }
  const reserves = members.filter((m) => m.position === null).length;
  if (size + reserves > 10) return refused('team_members_cap: more than 10', { size, reserves });
  const others = tables.teams.filter(
    (t) => t !== team && t['tournament_id'] === team['tournament_id'],
  );
  for (const other of others) {
    const clash = liveOf(other).find((s) => members.some((m) => m.person_id === s.person_id));
    if (clash) {
      return refused('team_member_elsewhere: on another team', {
        personId: clash.person_id,
        teamId: other['id'],
        teamName: other['name'],
      });
    }
  }
  return null;
}

/** THE WRITE of 0304, a and b: who left loses her rating; a rating of the same weapon stays. */
function writeRatings(teamId: unknown, args: Row, ratings: Row[]) {
  const named = new Set((args['p_members'] as Member[]).map((member) => member.person_id));
  const own = (row: Row) => row['team_id'] === teamId;
  for (const row of ratings.filter((r) => own(r) && !named.has(String(r['person_id'])))) {
    ratings.splice(ratings.indexOf(row), 1);
  }
  for (const sent of args['p_ratings'] as Row[]) {
    if (!named.has(String(sent['person_id']))) continue;
    const row = ratings.find((r) => own(r) && r['person_id'] === sent['person_id']);
    if (!row) ratings.push({ id: `r-new-${String(sent['person_id'])}`, team_id: teamId, ...sent });
    else if (row['weapon'] !== sent['weapon']) Object.assign(row, sent);
  }
}

/** THE WRITE of 0304, c: one row per team and kind. */
export function writeAcceptances(teamId: unknown, args: Row, exceptions: Row[]) {
  for (const { kind, status, roster_key, rule_key } of args['p_accepts'] as Row[]) {
    const row = exceptions.find((e) => e['team_id'] === teamId && e['kind'] === kind);
    const keys = { status, roster_key, rule_key };
    if (row) Object.assign(row, keys);
    else exceptions.push({ id: `x-${String(kind)}`, team_id: teamId, kind, ...keys });
  }
}

/** The function over `tables`; `slotOf` makes the row of a member as the roster read answers it. */
export function rosterWrite(
  tables: RosterTables,
  slotOf: (personId: string, position: number | null, captain: boolean) => Row,
) {
  return (args: Row): ChainResult => {
    const team = tables.teams.find((row) => row['id'] === args['p_team_id']);
    if (!team) return refused('team_not_found: no longer exists', { teamId: args['p_team_id'] });
    const refusal = refusalOf(team, args, tables) ?? writeRefusal(team, args, tables);
    if (refusal) return refusal;
    team['size'] = args['p_size'];
    team['team_slots'] = (args['p_members'] as Member[]).map((member) =>
      slotOf(member.person_id, member.position, member.is_captain ?? false),
    );
    writeRatings(team['id'], args, tables.ratings);
    writeAcceptances(team['id'], args, tables.exceptions);
    return { data: null, error: null };
  };
}
