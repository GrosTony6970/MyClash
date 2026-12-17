import { NotFoundException } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { armouryOf, type ArmouryCallView, type ArmouryView } from '@myclash/types/armoury';
import { databaseFailed, pagedReadOrFault } from '../../common/database-failed';
import { READ_PAGE } from '../../common/postgrest-in-list';
import { readEveryRowById } from '../../common/read-every-row-by-id';
import { teamRostersOf } from '../teams/team-roster-read';
import {
  callViewOf,
  type CallRow,
  type LinkRow,
  type RollRow,
  type WeaponRow,
} from './armoury-view';

/**
 * The reads of the Armoury page (rulings 1410, 1411; spec "An Armoury call"). Every read is held to
 * the Tournament of the route: a call of another Tournament is a 404, as a call that is gone.
 */

export const CALL_SELECT = 'id, tournament_id, started_at, closed_at';
export const LINK_SELECT =
  'match_id, replaced, matches(red_team_id, blue_team_id, match_number_label)';
export const ROLL_SELECT =
  'id, seq, match_id, team_id, number, kind, fixes_seq, face, faces, weapon, typed';
export const WEAPON_SELECT = 'id, match_id, team_id, number, weapon';
export const CALLS_SELECT = 'id, started_at, closed_at, armoury_call_matches(match_id, replaced)';

export const callNotFound = () =>
  new NotFoundException({ code: 'armoury_call_not_found', message: 'The call is gone.' });

/** The Tournament's stock of now: null for no Armoury. */
export async function stockOf(db: SupabaseClient, tournamentId: string) {
  const { data, error } = await db
    .from('tournaments')
    .select('id, armoury')
    .eq('id', tournamentId)
    .maybeSingle();
  if (error) throw databaseFailed('the read of tournaments', error);
  return armouryOf((data as { armoury?: unknown } | null)?.armoury);
}

/** `GET tournaments/:id/armoury`: the stock, the calls (newest first) and the teams. */
export async function armouryViewOf(
  db: SupabaseClient,
  tournamentId: string,
): Promise<ArmouryView> {
  const stock = await stockOf(db, tournamentId);
  const calls = await db
    .from('armoury_calls')
    .select(CALLS_SELECT)
    .eq('tournament_id', tournamentId)
    .order('started_at', { ascending: false });
  if (calls.error) throw databaseFailed('the read of armoury_calls', calls.error);
  const teams = await db
    .from('teams')
    .select('id, name, size')
    .eq('tournament_id', tournamentId)
    .order('name');
  if (teams.error) throw databaseFailed('the read of teams', teams.error);
  type Call = CallRow & { armoury_call_matches: { match_id: string; replaced: boolean }[] | null };
  return {
    stock,
    calls: ((calls.data ?? []) as Call[]).map((c) => ({
      id: c.id,
      startedAt: c.started_at,
      closedAt: c.closed_at,
      matchIds: (c.armoury_call_matches ?? []).filter((l) => !l.replaced).map((l) => l.match_id),
    })),
    teams: (teams.data ?? []) as ArmouryView['teams'],
  };
}

/** The call's row, held to the Tournament of the route. */
export async function callRowOf(db: SupabaseClient, tournamentId: string, callId: string) {
  const { data, error } = await db
    .from('armoury_calls')
    .select(CALL_SELECT)
    .eq('id', callId)
    .maybeSingle();
  if (error) throw databaseFailed('the read of armoury_calls', error);
  const row = data as (CallRow & { tournament_id: string }) | null;
  if (!row || row.tournament_id !== tournamentId) throw callNotFound();
  return row;
}

/** `GET …/armoury/calls/:callId`: the call, its seats, its history, the stock of now. */
export async function callViewRead(
  db: SupabaseClient,
  tournamentId: string,
  callId: string,
): Promise<ArmouryCallView> {
  const call = await callRowOf(db, tournamentId, callId);
  const links = await db.from('armoury_call_matches').select(LINK_SELECT).eq('call_id', callId);
  if (links.error) throw databaseFailed('the read of armoury_call_matches', links.error);
  const linkRows = (links.data ?? []) as unknown as LinkRow[];
  const rolls = await pagedReadOrFault('the read of armoury_rolls', async () =>
    readEveryRowById<RollRow & { id: string }>((after) => {
      const query = db.from('armoury_rolls').select(ROLL_SELECT).eq('call_id', callId).order('id');
      return (after === undefined ? query : query.gt('id', after)).limit(READ_PAGE);
    }),
  );
  const bouts = linkRows.filter((l) => !l.replaced).map((l) => l.match_id);
  const weapons = await pagedReadOrFault('the read of match_weapons', async () =>
    bouts.length === 0
      ? { rows: [] }
      : readEveryRowById<WeaponRow & { id: string }>((after) => {
          const query = db
            .from('match_weapons')
            .select(WEAPON_SELECT)
            .in('match_id', bouts)
            .eq('voided', false)
            .order('id');
          return (after === undefined ? query : query.gt('id', after)).limit(READ_PAGE);
        }),
  );
  const teamIds = linkRows.flatMap((l) =>
    l.replaced ? [] : [l.matches?.red_team_id, l.matches?.blue_team_id],
  );
  const rosters = await pagedReadOrFault('the read of teams', () =>
    teamRostersOf(db, { teamIds: teamIds.filter((t): t is string => typeof t === 'string') }),
  );
  return callViewOf(
    call,
    linkRows,
    rolls.rows,
    weapons.rows,
    rosters,
    await stockOf(db, tournamentId),
  );
}
