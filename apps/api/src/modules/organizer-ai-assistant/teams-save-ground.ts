/**
 * teams-save-ground.ts — a team Tournament as Claude's draft of its teams finds it (slice S9, ruling 1080):
 * its teams with their people, who is on the Event, its size, its cap, its weapon per seat, and whether it
 * is drawn. The tool and Apply read it here, so they compare the same thing.
 */
import { seatWeaponsOf, type SeatWeapons } from '@myclash/types/seat-weapons';
import type { TeamWire } from '@myclash/types/team-view';
import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed } from '../../common/database-failed';
import { storedKind } from '../events/tournament-kind';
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
  };
  /** Everybody on the Event. */
  roster: EventPerson[];
  /** Those of them with no MyClash profile: the referee rules cannot see them. */
  withoutProfile: ReadonlySet<string>;
  /** Every team, the ones that are out too, each with its verdict on the team rules. */
  teams: TeamWire[];
  /** A Pool or the bracket holds a team already. */
  drawn: boolean;
}

/** Null when the Event has no such team Tournament. */
export async function readTeamsGround(
  db: SupabaseClient,
  { teams }: Pick<RowOwners, 'teams'>,
  eventId: string,
  tournamentId: string,
): Promise<TeamsGround | null> {
  const { data, error } = await db
    .from('tournaments')
    .select('id, name, status, entrant_kind, team_default_size, max_participants, seat_weapons')
    .eq('id', tournamentId)
    .eq('event_id', eventId)
    .maybeSingle();
  if (error) throw databaseFailed('the read of tournaments', error);
  const row = data as {
    id: string;
    name: string;
    status: string;
    entrant_kind: unknown;
    team_default_size: number | null;
    max_participants: number | null;
    seat_weapons: unknown;
  } | null;
  if (!row || storedKind(row.entrant_kind) !== 'team') return null;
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
    },
    roster: people.map(({ id, given_name, family_name, clubs }) => ({
      id,
      given_name: given_name ?? '',
      family_name: family_name ?? '',
      clubs,
    })),
    withoutProfile: new Set(people.flatMap((one) => (one.global_person_id ? [] : [one.id]))),
    teams: list,
    drawn,
  };
}
