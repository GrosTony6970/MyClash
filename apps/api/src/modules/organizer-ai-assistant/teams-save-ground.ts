/**
 * teams-save-ground.ts — a team Tournament as Claude's draft of its teams finds it (slice S9, ruling 1080):
 * its teams with their people, who is on the Event, its size, its cap, its weapon per seat, and whether it
 * is drawn. The tool and Apply read it here, so they compare the same thing.
 */
import { seatWeaponsOf, type SeatWeapons } from '@myclash/types/seat-weapons';
import { teamRulesOf } from '@myclash/types/team-rules';
import type { TeamWire } from '@myclash/types/team-view';
import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed } from '../../common/database-failed';
import type { EventPerson } from '../persons/person-by-name';
import { isDrawn } from '../teams/composition/refresh';
import { readPeople } from './referee-roster-ground';
import type { RowOwners } from './row-actions';

export interface TeamsGround {
  tournament: {
    id: string;
    name: string;
    status: string;
    /** The size of a new team that gives none; null: the Tournament has none. */
    defaultSize: number | null;
    cap: number | null;
    seatWeapons: SeatWeapons;
    /** It has team rules, or a stored list of them that cannot be read. */
    hasRules: boolean;
  };
  /** Everybody on the Event. */
  roster: EventPerson[];
  /** The MyClash profile of each: the referee rules cannot see somebody with none. */
  profiles: ReadonlyMap<string, string>;
  /** Every team, the ones that are out too, each with its verdict on the team rules. */
  teams: TeamWire[];
  /** A Pool or the bracket holds a team already. */
  drawn: boolean;
}

interface TournamentRow {
  id: string;
  name: string;
  status: string;
  team_default_size: number | null;
  max_participants: number | null;
  seat_weapons: unknown;
  team_rules: unknown;
}

/**
 * Null when the Event has no such Tournament. Its kind is not asked here: the tool says it, and the owner of
 * the teams refuses a list for a Tournament of Fighters.
 */
export async function readTeamsGround(
  db: SupabaseClient,
  { teams }: Pick<RowOwners, 'teams'>,
  eventId: string,
  tournamentId: string,
): Promise<TeamsGround | null> {
  const { data, error } = await db
    .from('tournaments')
    .select('id, name, status, team_default_size, max_participants, seat_weapons, team_rules')
    .eq('id', tournamentId)
    .eq('event_id', eventId)
    .maybeSingle();
  if (error) throw databaseFailed('the read of tournaments', error);
  const row = data as TournamentRow | null;
  if (!row) return null;
  const [people, list, drawn] = await Promise.all([
    readPeople(db, eventId),
    // A draft is an admin's: they may read the finding of the women rule, which names nobody in a draft.
    teams.list(tournamentId, () => Promise.resolve(true)),
    isDrawn(db, tournamentId),
  ]);
  return {
    tournament: {
      id: row.id,
      name: row.name,
      status: row.status,
      defaultSize: row.team_default_size,
      cap: row.max_participants,
      seatWeapons: seatWeaponsOf(row.seat_weapons),
      hasRules: teamRulesOf(row.team_rules)?.length !== 0,
    },
    roster: people.map(({ id, given_name, family_name, clubs }) => ({
      id,
      given_name: given_name ?? '',
      family_name: family_name ?? '',
      clubs,
    })),
    profiles: new Map(
      people.flatMap((one) => (one.global_person_id ? [[one.id, one.global_person_id]] : [])),
    ),
    teams: list,
    drawn,
  };
}
