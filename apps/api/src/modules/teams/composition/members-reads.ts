import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed } from '../../../common/database-failed';
import { inListChunks } from '../../../common/postgrest-in-list';
import type { RatedPerson } from '../../hema-ratings/event-hema-ratings-id';
import { personName } from '../../referees/referee-match-assignments';
import { tournamentGone } from '../team-refusals';
import type { TeamRuleAcceptance } from './evaluate';
import type { FrozenRating } from './facts';
import {
  acceptanceOf,
  frozenRatingOf,
  type AcceptanceRow,
  type FrozenRatingRow,
} from './stored-rows';

/**
 * The reads of the members check (`members-check.ts`, slice 7a T6): the Tournament, the Persons
 * sent, and the team's frozen ratings and acceptances. A failed read is `databaseFailed`'s answer.
 */

const TOURNAMENT_SELECT = 'event_id, weapon, team_rules, ruleset_config';
const PERSON_SELECT = 'id, club_id, hema_ratings_id, global_persons(hema_ratings_id)';
const RATING_SELECT = 'person_id, weapon, rating';
const ACCEPTANCE_SELECT = 'kind, status, roster_key, rule_key';

export interface TournamentRow {
  event_id: string;
  weapon: string | null;
  team_rules: unknown;
  ruleset_config: unknown;
}

export interface PersonRow extends RatedPerson {
  id: string;
  club_id: string | null;
}

export async function tournamentOf(
  db: SupabaseClient,
  tournamentId: string,
): Promise<TournamentRow> {
  const { data, error } = await db
    .from('tournaments')
    .select(TOURNAMENT_SELECT)
    .eq('id', tournamentId)
    .maybeSingle();
  if (error) throw databaseFailed('the read of tournaments', error);
  if (!data) throw tournamentGone();
  return data as TournamentRow;
}

/** At most 20 ids (10 seats, 10 Reserves): one read. */
export async function personsOf(
  db: SupabaseClient,
  eventId: string,
  personIds: readonly string[],
): Promise<PersonRow[]> {
  if (personIds.length === 0) return [];
  const { data, error } = await db
    .from('persons')
    .select(PERSON_SELECT)
    .in('id', [...new Set(personIds)])
    .eq('event_id', eventId);
  if (error) throw databaseFailed('the read of persons', error);
  return (data ?? []) as PersonRow[];
}

/** The names of those of `personIds` who are on the Event's list, by id. */
export async function namesOnEvent(
  db: SupabaseClient,
  eventId: string,
  personIds: readonly string[],
): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  for (const piece of inListChunks([...new Set(personIds)])) {
    const { data, error } = await db
      .from('persons')
      .select('id, given_name, family_name')
      .in('id', piece)
      .eq('event_id', eventId);
    if (error) throw databaseFailed('the read of persons', error);
    type Person = { id: string; given_name: string | null; family_name: string | null };
    for (const person of (data ?? []) as Person[]) names.set(person.id, personName(person));
  }
  return names;
}

export async function frozenOf(db: SupabaseClient, teamId: string): Promise<FrozenRating[]> {
  const { data, error } = await db
    .from('team_member_ratings')
    .select(RATING_SELECT)
    .eq('team_id', teamId);
  if (error) throw databaseFailed('the read of team_member_ratings', error);
  return ((data ?? []) as FrozenRatingRow[]).map(frozenRatingOf);
}

export async function acceptancesOf(
  db: SupabaseClient,
  teamId: string,
): Promise<TeamRuleAcceptance[]> {
  const { data, error } = await db
    .from('team_rule_exceptions')
    .select(ACCEPTANCE_SELECT)
    .eq('team_id', teamId);
  if (error) throw databaseFailed('the read of team_rule_exceptions', error);
  return ((data ?? []) as AcceptanceRow[]).map(acceptanceOf);
}
