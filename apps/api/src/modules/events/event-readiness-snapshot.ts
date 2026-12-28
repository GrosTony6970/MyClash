/**
 * Raw readiness rows, folded into the snapshot the rules judge.
 *
 * Arithmetic, not opinion — which is exactly why it is a separate file from
 * `event-readiness.ts`. Nothing here decides whether an event is ready; it
 * decides what the rows SAY, and every judgement about what that means lives
 * next door. Split when the combined module outgrew the 400-line file budget,
 * along the seam the two test files had always assumed.
 *
 * Pure — its one runtime import, the rating-id reader, is pure too — so the foldings
 * that carry real judgement are testable without a Supabase mock chain.
 */
import { eventHemaRatingsId } from '../hema-ratings/event-hema-ratings-id';
import type { ReadinessRosterSnapshot, ReadinessRows, ReadinessSnapshot } from './event-readiness';
import { emptyPoolPlaces } from './event-readiness-places';

/**
 * "Active" mirrors `countUniqueActiveFighters` and the dashboard's registered
 * total: a waitlisted, withdrawn or disqualified entry is not someone who will
 * step on a piste, so none of them count toward the two-fighter floor.
 */
const INACTIVE_REGISTRATION_STATUSES = new Set(['withdrawn', 'disqualified', 'waitlist']);

/**
 * Fold the raw rows into the per-tournament snapshot the rules run on.
 *
 * Pure, and separate from the query layer, because two of the foldings carry
 * real judgement worth testing without a Supabase mock:
 *
 * - **A pool's referee places are held via EITHER scope** (`emptyPoolPlaces`): a
 *   duty is written on a whole pool or on a single fight.
 *
 * - **A match is scheduled only with BOTH a piste and a time.** Either alone
 *   cannot be put on the board. Same predicate the organizer chat uses to list
 *   unscheduled matches.
 */
export function buildReadinessSnapshot(rows: ReadinessRows): ReadinessSnapshot {
  const { phaseTypesByTournament, tournamentByPhase } = indexPhases(rows.phases);
  const poolIdsByTournament = indexPools(rows.pools, tournamentByPhase);
  const swissRoundsByTournament = countByTournament(rows.swissRounds, tournamentByPhase);

  const fighters = countActiveRegistrations(rows.registrations);
  const teams = countTeams(rows.teams);
  const boutStats = summariseBouts(rows.matches, tournamentByPhase);
  const inNoPool = countFightersInNoPool(rows);
  const scored = new Set(rows.scoredLiceIds);

  return {
    liceCount: rows.liceIds.length,
    pendingReviewCount: rows.pendingReviews.length,
    licesWithoutScorer: rows.liceIds.filter((id) => !scored.has(id)).length,
    roster: summariseRosterQuality(rows),
    tournaments: rows.tournaments.map((tournament) => {
      const types = phaseTypesByTournament.get(tournament.id) ?? new Set<string>();
      const poolIds = poolIdsByTournament.get(tournament.id) ?? [];
      const stats = boutStats.get(tournament.id);
      const short = emptyPoolPlaces(poolIds, rows.poolPlaces.get(tournament.id) ?? [], rows);
      const teamRules = rows.teamRules.get(tournament.id);
      return {
        id: tournament.id,
        name: tournament.name,
        rulesetCode: tournament.ruleset_code,
        activeFighterCount: fighters.get(tournament.id) ?? 0,
        entrantKind: tournament.entrant_kind,
        formatJson: tournament.format_json,
        teamCount: teams.get(tournament.id) ?? 0,
        hasPoolPhase: types.has('pool'),
        hasSwissPhase: types.has('swiss'),
        hasElimPhase: types.has('single_elim') || types.has('double_elim'),
        poolCount: poolIds.length,
        swissRoundCount: swissRoundsByTournament.get(tournament.id) ?? 0,
        poolsShortOfReferees: short.pools,
        emptyRefereePlaces: short.places,
        fightersInNoPool: inNoPool.get(tournament.id) ?? 0,
        boutCount: stats?.total ?? 0,
        unplacedBoutCount: stats?.unscheduled ?? 0,
        // Absent, not zeros, for a Tournament with no team rule: its row is omitted (Call 24).
        ...(teamRules && { teamRules }),
      };
    }),
  };
}

function indexPhases(phases: ReadinessRows['phases']): {
  phaseTypesByTournament: Map<string, Set<string>>;
  tournamentByPhase: Map<string, string>;
} {
  const phaseTypesByTournament = new Map<string, Set<string>>();
  const tournamentByPhase = new Map<string, string>();
  for (const phase of phases) {
    tournamentByPhase.set(phase.id, phase.tournament_id);
    const types = phaseTypesByTournament.get(phase.tournament_id) ?? new Set<string>();
    types.add(phase.type);
    phaseTypesByTournament.set(phase.tournament_id, types);
  }
  return { phaseTypesByTournament, tournamentByPhase };
}

/** Count phase-scoped rows per tournament, via their phase. */
function countByTournament(
  rows: Array<{ phase_id: string }>,
  tournamentByPhase: Map<string, string>,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const row of rows) {
    const tournamentId = tournamentByPhase.get(row.phase_id);
    if (!tournamentId) continue;
    out.set(tournamentId, (out.get(tournamentId) ?? 0) + 1);
  }
  return out;
}

function indexPools(
  pools: ReadinessRows['pools'],
  tournamentByPhase: Map<string, string>,
): Map<string, string[]> {
  const poolIdsByTournament = new Map<string, string[]>();
  for (const pool of pools) {
    const tournamentId = tournamentByPhase.get(pool.phase_id);
    if (!tournamentId) continue;
    poolIdsByTournament.set(tournamentId, [
      ...(poolIdsByTournament.get(tournamentId) ?? []),
      pool.id,
    ]);
  }
  return poolIdsByTournament;
}

/** Every team read counts: the read leaves an out team out (ruling 1347); a team has no waitlist. */
function countTeams(teams: ReadinessRows['teams']): Map<string, number> {
  const counts = new Map<string, number>();
  for (const team of teams) {
    counts.set(team.tournament_id, (counts.get(team.tournament_id) ?? 0) + 1);
  }
  return counts;
}

function countActiveRegistrations(
  registrations: ReadinessRows['registrations'],
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const registration of registrations) {
    if (INACTIVE_REGISTRATION_STATUSES.has(registration.status ?? '')) continue;
    counts.set(registration.tournament_id, (counts.get(registration.tournament_id) ?? 0) + 1);
  }
  return counts;
}

/**
 * Roster quality over the people who will actually fight.
 *
 * Two intersections carry the meaning:
 *
 * - **Active registrations only.** `persons` is event-scoped and holds staff and
 *   instructors too. "12 people have no club" is a lie if four of them are
 *   volunteers, and an organiser who chases those four once stops trusting the
 *   row.
 *
 * - **Distinct PEOPLE, not registrations.** A fighter entered in longsword and
 *   rapier is one person with one club; counting registrations would double
 *   every gap and make the numbers move when a tournament is added.
 *
 * The rating is read from the local row OR the linked global identity. Those are
 * two places the same fact can live — `persons.hema_ratings_id` is what an
 * importer writes, `global_persons.hema_ratings_id` is what a claimed profile
 * carries — and reporting a rated fighter as unrated because the id sits on the
 * other row would be a false gap.
 */
function summariseRosterQuality(rows: ReadinessRows): ReadinessRosterSnapshot {
  const activeIds = new Set<string>();
  for (const registration of rows.registrations) {
    if (INACTIVE_REGISTRATION_STATUSES.has(registration.status ?? '')) continue;
    activeIds.add(registration.person_id);
  }

  const snapshot: ReadinessRosterSnapshot = {
    activeFighterCount: 0,
    withoutClub: 0,
    withoutRatingsId: 0,
    withoutGlobalIdentity: 0,
  };

  for (const person of rows.persons) {
    if (!activeIds.has(person.id)) continue;
    snapshot.activeFighterCount += 1;
    if (!person.club_id) snapshot.withoutClub += 1;
    if (!person.global_person_id) snapshot.withoutGlobalIdentity += 1;
    if (!eventHemaRatingsId(person)) snapshot.withoutRatingsId += 1;
  }

  return snapshot;
}

/** The active Fighters of each Tournament that none of the event's Pools holds. */
function countFightersInNoPool(rows: ReadinessRows): Map<string, number> {
  const pooled = new Set(rows.pooledRegistrationIds);
  return countActiveRegistrations(rows.registrations.filter((r) => !pooled.has(r.id)));
}

/** The bouts of every phase; one already on or fought asks for no piste any more. */
function summariseBouts(
  matches: ReadinessRows['matches'],
  tournamentByPhase: Map<string, string>,
): Map<string, { total: number; unscheduled: number }> {
  const stats = new Map<string, { total: number; unscheduled: number }>();
  for (const match of matches) {
    const tournamentId = tournamentByPhase.get(match.phase_id);
    if (!tournamentId || match.status === 'voided') continue;
    const entry = stats.get(tournamentId) ?? { total: 0, unscheduled: 0 };
    entry.total += 1;
    const toCome = (match.status ?? 'scheduled') === 'scheduled';
    if (toCome && (!match.lice_id || !match.scheduled_at)) entry.unscheduled += 1;
    stats.set(tournamentId, entry);
  }
  return stats;
}
