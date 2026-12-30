/**
 * The rows that the cards of a Fighter are made of, one function for each read. `cards-fighter.ts` holds the rules.
 * A failed read is a fault, as in `recap-reads.ts`.
 */
import type { PhaseType } from '@myclash/rules';
import { inTheirPlace } from '@myclash/types/corrected-hits';
import type { SupabaseClient } from '@supabase/supabase-js';
import { isPublicTournamentEmbed } from '../../common/auth/competition-visibility';
import { databaseFailed } from '../../common/database-failed';
import { readEveryRowOfListOrFault } from '../../common/read-every-row-in-chunks';
import { BOUT_RULES } from '../matches/bout-rules';
import { wasFought } from '../matches/forfeit-end-reason';
import { LIST_BOARD_ROUNDS } from '../matches/list-board';
import type { NamedPerson } from '../presentation/presentation-members';
import type { NamedTournamentRow, RecapPerson, TournamentRow } from './recap-parts';
import { ENTRY_BOUT_SELECT, type EntryBoutRow, idsOf, readFinishedBouts } from './recap-reads';

/** The Event as the cover names it. */
export type RecapEventRow = {
  id: string;
  name: string;
  start_date: string;
  end_date: string;
  timezone: string;
};

/** Undefined when it was deleted since the part was read. */
export async function readRecapEvent(
  db: SupabaseClient,
  eventId: string,
): Promise<RecapEventRow | undefined> {
  const { data, error } = await db
    .from('events')
    .select('id, name, start_date, end_date, timezone')
    .eq('id', eventId)
    .maybeSingle();
  if (error) throw databaseFailed('the read of events', error);
  return (data as RecapEventRow | null) ?? undefined;
}

export type NamedRow = NamedPerson & { clubs: { name: string } | null };

/** The name, the club and the photo: of the Event's roster row, else of the profile (a referee, an instructor). */
export async function readNamed(
  db: SupabaseClient,
  { personId, globalPersonId }: RecapPerson,
): Promise<NamedRow | undefined> {
  if (personId !== null) {
    const { data, error } = await db
      .from('persons')
      .select('id, given_name, family_name, clubs(name), global_persons(photo_url)')
      .eq('id', personId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of persons', error);
    return (data as unknown as NamedRow | null) ?? undefined;
  }
  const { data, error } = await db
    .from('global_persons')
    .select('id, given_name, family_name, photo_url, clubs(name)')
    .eq('id', globalPersonId ?? '')
    .maybeSingle();
  if (error) throw databaseFailed('the read of global_persons', error);
  const profile = data as unknown as (NamedRow & { photo_url: string | null }) | null;
  return profile ? { ...profile, global_persons: profile } : undefined;
}

export type HerEntryRow = { id: string; status: string; tournaments: NamedTournamentRow };

/** Her entries in the Tournaments that the public can see. */
export async function readHerEntries(db: SupabaseClient, personId: string): Promise<HerEntryRow[]> {
  const entries = await readEveryRowOfListOrFault<HerEntryRow>(
    'the read of registrations',
    [personId],
    (piece) =>
      db
        .from('registrations')
        .select('id, status, tournaments(id, name, weapon, status, events(id, status, event_kind))')
        .in('person_id', piece),
  );
  return entries.filter((entry) => isPublicTournamentEmbed(entry.tournaments));
}

export type HerBoutRow = EntryBoutRow & {
  red_team_id: string | null;
  blue_team_id: string | null;
  winner_registration_id: string | null;
  winner_team_id: string | null;
  scheduled_at: string | null;
  red_score: number | null;
  blue_score: number | null;
  match_number_label: string | null;
  phases: { type: PhaseType; config_json: Record<string, unknown> | null };
  pools: { name: string } | null;
  bracket_slots: { round: number; position: number } | null;
  swiss_rounds: { round_number: number } | null;
  red_round_wins: number | null;
  blue_round_wins: number | null;
  current_round: number | null;
  /** Its copy of its rules, which `boutRulesOf` and `boutEngineOf` read. */
  match_rules: unknown;
};

/** Everything a card says of a bout, but its Exchanges. Its two sides are Fighters, or teams. */
export const HER_BOUT_SELECT =
  'id, red_registration_id, blue_registration_id, red_team_id, blue_team_id, winner_registration_id, ' +
  'winner_team_id, started_at, scheduled_at, end_reason, ' +
  `red_score, blue_score, match_number_label, ${LIST_BOARD_ROUNDS}, phases(type, config_json), pools(name), ` +
  `bracket_slots(round, position), swiss_rounds(round_number), ${BOUT_RULES}`;

export const readHerBouts = (
  db: SupabaseClient,
  entries: readonly HerEntryRow[],
): Promise<HerBoutRow[]> =>
  readFinishedBouts<HerBoutRow>(
    db,
    entries.map(({ id }) => id),
    HER_BOUT_SELECT,
  );

/**
 * When the places of this Tournament last could move, as one text to compare: its newest change of a bout, in any of
 * its phases (every write of a bout moves its `updated_at`, migration 0181), then the organiser's last answer about
 * entrants exactly level (0359), which writes no bout. Undefined when it has neither.
 */
export async function readLastChange(
  db: SupabaseClient,
  tournamentId: string,
): Promise<string | undefined> {
  const [bout, answer] = await Promise.all([
    db
      .from('matches')
      .select('updated_at, phases!inner(tournament_id)')
      .eq('phases.tournament_id', tournamentId)
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    db
      .from('level_picks')
      .select('picked_at')
      .eq('tournament_id', tournamentId)
      .order('picked_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  if (bout.error) throw databaseFailed('the read of matches', bout.error);
  if (answer.error) throw databaseFailed('the read of level_picks', answer.error);
  const changes = [
    (bout.data as { updated_at: string } | null)?.updated_at,
    (answer.data as { picked_at: string } | null)?.picked_at,
  ].filter((at) => at !== undefined);
  return changes.length > 0 ? changes.join(' ') : undefined;
}

export type HitRow = {
  id: string;
  match_id: string;
  sequence: number;
  type: 'clean' | 'afterblow' | 'double' | 'no_exchange';
  occurred_at: string;
  clock_time_ms: number | null;
  first_striker_color: 'red' | 'blue' | null;
  first_strike_value: number | null;
  afterblow_value: number | null;
};

/** A hit as the table holds it. A corrected one is voided, and the row that corrects it names it. */
type StoredHitRow = HitRow & { voided: boolean; corrected_exchange_id: string | null };

/**
 * The Exchanges of these bouts that count, a corrected one in the place of the first (ruling 1970). A voided one
 * never counts: it is read for its place alone, and is gone before anybody counts.
 */
export async function readHits(db: SupabaseClient, matchIds: readonly string[]): Promise<HitRow[]> {
  const rows = await readEveryRowOfListOrFault<StoredHitRow>(
    'the read of exchanges',
    matchIds,
    (piece) =>
      db
        .from('exchanges')
        .select(
          'id, match_id, sequence, type, occurred_at, clock_time_ms, first_striker_color, first_strike_value, afterblow_value, voided, corrected_exchange_id',
        )
        .in('match_id', piece),
  );
  return inTheirPlace(rows, ({ sequence, occurred_at, clock_time_ms }) => ({
    sequence,
    occurred_at,
    clock_time_ms,
  })).filter(({ voided }) => !voided);
}

export type PenaltyRow = {
  id: string;
  registration_id: string | null;
  team_id: string | null;
  sequence: number;
  occurred_at: string;
  score_delta: number | null;
};

/** The cards given in one bout: its score holds their points. */
export const readPenalties = (db: SupabaseClient, matchId: string): Promise<PenaltyRow[]> =>
  readEveryRowOfListOrFault<PenaltyRow>('the read of match_penalties', [matchId], (piece) =>
    db
      .from('match_penalties')
      .select('id, registration_id, team_id, sequence, occurred_at, score_delta')
      .in('match_id', piece)
      .eq('voided', false),
  );

export type CorrectionRow = Omit<PenaltyRow, 'score_delta'> & { points: number };

/** The score corrections of one bout: its score holds their points too. */
export const readCorrections = (db: SupabaseClient, matchId: string): Promise<CorrectionRow[]> =>
  readEveryRowOfListOrFault<CorrectionRow>(
    'the read of match_score_corrections',
    [matchId],
    (piece) =>
      db
        .from('match_score_corrections')
        .select('id, registration_id, team_id, sequence, occurred_at, points')
        .in('match_id', piece)
        .eq('voided', false),
  );

/** What the score of a bout holds beside its hits. */
export interface BesideHits {
  penalties: readonly PenaltyRow[];
  corrections: readonly CorrectionRow[];
}

/** The person of an entry, for "how many people did she meet". Nobody's name is read (ruling 1902). */
export type MetRow = {
  id: string;
  persons: { id: string; global_person_id: string | null; clubs: { name: string } | null } | null;
};

export const readMet = (db: SupabaseClient, entryIds: readonly string[]): Promise<MetRow[]> =>
  readEveryRowOfListOrFault<MetRow>('the read of registrations', entryIds, (piece) =>
    db
      .from('registrations')
      .select('id, persons(id, global_person_id, clubs(name))')
      .in('id', piece),
  );

type PastEntryRow = {
  id: string;
  tournaments: (TournamentRow & { events: { start_date: string } | null }) | null;
};

/**
 * The profiles this one fought at the public Events that began before this day (ruling 1917). The bouts of
 * the Event itself are not among them, nor a forfeit given before the Start: nobody met there.
 */
export async function readMetBefore(
  db: SupabaseClient,
  profileId: string,
  day: string,
): Promise<Set<string>> {
  const entries = await readEveryRowOfListOrFault<PastEntryRow>(
    'the read of registrations',
    [profileId],
    (piece) =>
      db
        .from('registrations')
        .select(
          'id, persons!inner(global_person_id), tournaments(id, status, events(id, status, event_kind, start_date))',
        )
        .in('persons.global_person_id', piece),
  );
  const past = entries.filter(
    ({ tournaments }) =>
      isPublicTournamentEmbed(tournaments) && (tournaments?.events?.start_date ?? day) < day,
  );
  const hers = new Set(past.map(({ id }) => id));
  const bouts = await readFinishedBouts<EntryBoutRow>(db, [...hers], ENTRY_BOUT_SELECT);
  const others = bouts
    .filter(wasFought)
    .flatMap((bout) => [bout.red_registration_id, bout.blue_registration_id])
    .filter((id) => id === null || !hers.has(id));
  const met = await readMet(db, idsOf(others));
  return new Set(idsOf(met.map(({ persons }) => persons?.global_person_id ?? null)));
}
