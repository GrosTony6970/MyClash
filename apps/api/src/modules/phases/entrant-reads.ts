import { NotFoundException } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { READ_PAGE } from '../../common/postgrest-in-list';
import { PageReadFailed, readEveryRowById } from '../../common/read-every-row-by-id';
import { teamRostersOf, type TeamRoster } from '../teams/team-roster-read';
import { storedKind, type EntrantKind } from '../events/tournament-kind';
import type { DrawTeam } from './team-pool-draw';
import { databaseFailed } from '../../common/database-failed';
import { sideKey } from '@myclash/types/side-key';
import type { TournamentFormat } from '@myclash/types/tournament-format';
import { formatOfTournament, isDrawn, phaseOfRound, poolPhasesOf } from './pool-phases';
import { plannedTiers } from './pool-rounds/round-field';

/**
 * The reads Pools and brackets draw a Tournament's entrants from (call 7 of slice 1c-2b, ruling
 * 1138). PostgREST can cut a read at 1000 rows and says nothing, so each read is paged by id
 * (`readEveryRowById`): the 1001st team or Registration is drawn too. A refused page answers
 * through `databaseFailed` (a scrubbed 500, or a 400 `database_refused`).
 */

type Row = Record<string, unknown>;

/** A paged read whose refused page answers through `databaseFailed`. */
export async function orRefused<T>(read: Promise<T>): Promise<T> {
  try {
    return await read;
  } catch (err) {
    if (err instanceof PageReadFailed) throw databaseFailed('a paged read of the entrants', err);
    throw err;
  }
}

/** A team as the bracket's ranking reads it: whether it is out, and since when (ruling 1365). */
export type RankedDrawTeam = DrawTeam & { out_status: string | null; out_since: string | null };

/**
 * A team Tournament's teams as the draw reads them, by id: every team that is in (ruling 1338), for
 * a Pool generation and the bracket size. `withOut`: every team, out ones too, with `out_status`
 * and `out_since`, for the bracket's ranking (ruling 1364 ranks an out team, then replaces it only
 * when a team still in can take its seat).
 */
export async function readTeamsForDraw(
  db: SupabaseClient,
  tournamentId: string,
): Promise<DrawTeam[]>;
export async function readTeamsForDraw(
  db: SupabaseClient,
  tournamentId: string,
  opts: { withOut: true },
): Promise<RankedDrawTeam[]>;
export async function readTeamsForDraw(
  db: SupabaseClient,
  tournamentId: string,
  opts?: { withOut: true },
): Promise<DrawTeam[]> {
  const columns: string = opts
    ? 'id, seed, created_at, out_status, out_since'
    : 'id, seed, created_at';
  const { rows } = await orRefused(
    readEveryRowById<DrawTeam & Row>((after) => {
      const scoped = db
        .from('teams')
        .select<string, DrawTeam & Row>(columns)
        .eq('tournament_id', tournamentId);
      const query = (opts ? scoped : scoped.is('out_status', null)).order('id', {
        ascending: true,
      });
      return (after === undefined ? query : query.gt('id', after)).limit(READ_PAGE);
    }),
  );
  return rows;
}

/** The rosters of a team Tournament's teams (`teamRostersOf`), for the teams' rating. */
export function readTournamentRosters(
  db: SupabaseClient,
  tournamentId: string,
): Promise<TeamRoster[]> {
  return orRefused(teamRostersOf(db, { tournamentIds: [tournamentId] }));
}

/**
 * The active Registrations a Pool generation seats, by id, with what the spread reads: the seed,
 * the bib, the club and the HEMA Ratings ids. `persons` is reached through `person_id`
 * (`registrations.fighter_id` was retired in 0083); the rating is the roster row's, else the
 * profile's (`eventHemaRatingsId`).
 */
export async function readPoolRegistrations(
  db: SupabaseClient,
  tournamentId: string,
): Promise<Row[]> {
  const { rows } = await orRefused(
    readEveryRowById<Row>((after) => {
      const query = db
        .from('registrations')
        .select(
          'id, seed, bib_number, persons(club_id, hema_ratings_id, global_persons(hema_ratings_id))',
        )
        .eq('tournament_id', tournamentId)
        .in('status', ['registered', 'checked_in'])
        .order('id', { ascending: true });
      return (after === undefined ? query : query.gt('id', after)).limit(READ_PAGE);
    }),
  );
  return rows;
}

/** The Tournament's kind of entrant, read from its row (`storedKind`). No Tournament: 404. */
export async function storedKindOf(db: SupabaseClient, tournamentId: string): Promise<EntrantKind> {
  const { data, error } = await db
    .from('tournaments')
    .select('entrant_kind')
    .eq('id', tournamentId)
    .maybeSingle();
  if (error) throw databaseFailed('the read of tournaments', error);
  if (!data) throw new NotFoundException('Tournament not found');
  return storedKind((data as { entrant_kind?: unknown }).entrant_kind);
}

/**
 * The entrants still in, by id: a team Tournament's teams that are in (ruling 1338), else the
 * active Registrations. What a pool round is sized from, for both kinds (ruling 1427).
 */
export async function stillInIds(
  db: SupabaseClient,
  tournamentId: string,
  kind: EntrantKind,
): Promise<string[]> {
  return kind === 'team'
    ? (await readTeamsForDraw(db, tournamentId)).map((team) => team.id)
    : activeRegistrationIds(db, tournamentId);
}

/** How many entrants are still in (`stillInIds`). */
export async function countStillIn(
  db: SupabaseClient,
  tournamentId: string,
  kind: EntrantKind,
): Promise<number> {
  return (await stillInIds(db, tournamentId, kind)).length;
}

/**
 * How many Registrations an individual bracket counts as still in: the active ones, the same two
 * statuses a Pool seats. There is no `done` status (migration 0078's CHECK). Every id is
 * read, page after page, so the 1001st counts too.
 */
export async function countActiveRegistrations(
  db: SupabaseClient,
  tournamentId: string,
): Promise<number> {
  return (await activeRegistrationIds(db, tournamentId)).length;
}

/** The ids of the active Registrations, every page. */
async function activeRegistrationIds(db: SupabaseClient, tournamentId: string): Promise<string[]> {
  const { rows } = await orRefused(
    readEveryRowById<Row>((after) => {
      const query = db
        .from('registrations')
        .select('id')
        .eq('tournament_id', tournamentId)
        .in('status', ['registered', 'checked_in'])
        .order('id', { ascending: true });
      return (after === undefined ? query : query.gt('id', after)).limit(READ_PAGE);
    }),
  );
  return rows.map((row) => row['id'] as string);
}

/**
 * The entrants still in that a bracket takes: the teams of a team Tournament that are in (ruling
 * 1338), else the active Registrations; with several pool rounds, those of the last round
 * (`entrantsAfterRounds`), for both kinds (ruling 1427). Generate sizes an Auto bracket with it and refuses above it (ruling
 * 1373); Claude's bracket draft and the bracket page ask it too.
 */
export async function countBracketEntrants(
  db: SupabaseClient,
  tournamentId: string,
  kind: EntrantKind,
): Promise<number> {
  const [stillIn, format] = await Promise.all([
    stillInIds(db, tournamentId, kind),
    formatOfTournament(db, tournamentId),
  ]);
  if (format.poolRounds === 1) return stillIn.length;
  return entrantsAfterRounds(db, tournamentId, format, stillIn);
}

/**
 * The bracket is not larger than the last pool round (spec, call 11): once that round is drawn,
 * its Fighters still in; before, the smallest number that goes on after a round, at most those
 * still in. Today's limit, everyone still in, would allow 40 seats when 24 go on. A last round with
 * levels and places only counts its Upper Fighters alone (S2 part 3): the Lower ones never seed.
 */
async function entrantsAfterRounds(
  db: SupabaseClient,
  tournamentId: string,
  format: TournamentFormat,
  stillIn: readonly string[],
): Promise<number> {
  const last = phaseOfRound(await poolPhasesOf(db, tournamentId), format.poolRounds);
  const upperOnly = bracketTakesUpperOnly(format);
  if (last && isDrawn(last)) {
    // One round's Pools: a few dozen rows, each with its seats.
    const { data, error } = await db
      .from('pools')
      .select('tier, pool_members(registration_id, team_id)')
      .eq('phase_id', last.id);
    if (error) throw databaseFailed('the read of pools', error);
    const pools = (data ?? []) as Array<{
      tier: string | null;
      pool_members: Array<{ registration_id: string | null; team_id: string | null }>;
    }>;
    // A seat holds a Registration or a team (ruling 1427): its side key.
    const seated = new Set(
      pools
        .filter((pool) => !upperOnly || pool.tier === 'upper')
        .flatMap((pool) => pool.pool_members.map((m) => sideKey(m.registration_id, m.team_id))),
    );
    return stillIn.filter((id) => seated.has(id)).length;
  }
  return plannedBracketEntrants(format, stillIn.length);
}

/**
 * The field a bracket takes after the Pools, before the last pool round is drawn: those still in
 * with one round; else those the cuts let go on (`plannedTiers`), the Upper level alone when the
 * last round's levels go back by places. Pure: Generate's limit and the programme's estimate (S4)
 * both size the bracket with it.
 */
export function plannedBracketEntrants(format: TournamentFormat, stillIn: number): number {
  if (format.poolRounds === 1) return stillIn;
  const planned = plannedTiers(format, stillIn, format.poolRounds);
  return bracketTakesUpperOnly(format) ? planned.upper : planned.upper + planned.lower;
}

/**
 * The last pool round has levels that go back by places: the bracket takes its Upper Fighters
 * alone, and fills once its Upper Pools are over (`lastRoundGate`). Claude's bracket draft says so.
 */
export function bracketTakesUpperOnly(format: TournamentFormat): boolean {
  return format.cuts[format.poolRounds - 2]?.tiers?.back.way === 'places';
}

/**
 * The bracket page's count under the qualify box (ruling 1373, Call 10): the Tournament's stored
 * kind, then `countBracketEntrants`. No Tournament: 404.
 */
export async function bracketEntrantsOf(db: SupabaseClient, tournamentId: string): Promise<number> {
  return countBracketEntrants(db, tournamentId, await storedKindOf(db, tournamentId));
}

/** Every Registration of the Tournament, whatever its status, with its HEMA Ratings ids. */
export async function readRatedRegistrations(
  db: SupabaseClient,
  tournamentId: string,
): Promise<Row[]> {
  const { rows } = await orRefused(
    readEveryRowById<Row>((after) => {
      const query = db
        .from('registrations')
        .select('id, persons(hema_ratings_id, global_persons(hema_ratings_id))')
        .eq('tournament_id', tournamentId)
        .order('id', { ascending: true });
      return (after === undefined ? query : query.gt('id', after)).limit(READ_PAGE);
    }),
  );
  return rows;
}
