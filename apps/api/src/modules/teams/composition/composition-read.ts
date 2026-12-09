import type { SupabaseClient } from '@supabase/supabase-js';
import { teamRulesOf, type TeamComposition, type TeamRule } from '@myclash/types/team-rules';
import { databaseFailed } from '../../../common/database-failed';
import { readEveryRowOfListOrFault } from '../../../common/read-every-row-in-chunks';
import type { TeamRoster } from '../team-roster-read';
import { isTeamSizeLocked } from '../team-size-lock';
import { compositionOf, sizeBreaksOf, type TeamRuleAcceptance } from './evaluate';
import { teamFactsOf, type FrozenRating } from './facts';

/**
 * Each team judged against its Tournament's team rules, for the Teams list and the members
 * write's answer (slice 7a, T4). One read of the Tournaments; then, only for the teams of a
 * Tournament that holds a rule (Call 17), their frozen ratings and their acceptances, and only
 * for a Tournament that holds a Club rule, the members' Clubs. A Tournament with no rule reads
 * nothing more, and its teams answer null. A stored list that cannot be read reads nothing more
 * either: its teams answer "missing data" (Call 10).
 *
 * The reads are not one transaction: a save between two of them shows a mixed verdict for one
 * read, and the next read is whole (the plan's race 6).
 */

const TOURNAMENT_SELECT = 'id, weapon, team_rules, ruleset_config';
/** `id` for the paging by id (`readEveryRowById`). */
const RATING_SELECT = 'id, team_id, person_id, weapon, rating';
const ACCEPTANCE_SELECT = 'id, team_id, kind, status, roster_key, rule_key';
const CLUB_SELECT = 'id, club_id';

interface TournamentRow {
  id: string;
  weapon: string | null;
  team_rules: unknown;
  ruleset_config: unknown;
}

interface RatingRow extends Record<string, unknown> {
  id: string;
  team_id: string;
  person_id: string;
  weapon: string;
  rating: number | string | null;
}

interface AcceptanceRow extends Record<string, unknown> {
  id: string;
  team_id: string;
  kind: string;
  status: string;
  roster_key: string;
  rule_key: string;
}

interface ClubRow extends Record<string, unknown> {
  id: string;
  club_id: string | null;
}

/** A Tournament as the judge reads it: its rules (null: cannot be read) and the facts' columns. */
interface RulesOf {
  rules: TeamRule[] | null;
  tournament: { weapon: string | null; ruleset_config: unknown };
}

async function tournamentsOf(
  db: SupabaseClient,
  rosters: readonly TeamRoster[],
): Promise<Map<string, RulesOf>> {
  const ids = [...new Set(rosters.map((roster) => roster.tournamentId))];
  const { data, error } = await db.from('tournaments').select(TOURNAMENT_SELECT).in('id', ids);
  if (error) throw databaseFailed('the read of tournaments', error);
  return new Map(
    ((data ?? []) as TournamentRow[]).map((row) => [
      row.id,
      {
        rules: teamRulesOf(row.team_rules),
        tournament: { weapon: row.weapon, ruleset_config: row.ruleset_config },
      },
    ]),
  );
}

const isClubRule = (rule: TeamRule) => rule.kind === 'club_same' || rule.kind === 'club_mixed';

/** Rows grouped by their team. */
function byTeam<R extends { team_id: string }, T>(rows: readonly R[], map: (row: R) => T) {
  const grouped = new Map<string, T[]>();
  for (const row of rows) grouped.set(row.team_id, [...(grouped.get(row.team_id) ?? []), map(row)]);
  return grouped;
}

/** What the judge reads beyond the roster, for the teams of a Tournament that holds a rule. */
interface Stored {
  frozen: Map<string, FrozenRating[]>;
  acceptances: Map<string, TeamRuleAcceptance[]>;
  clubs: Map<string, string | null>;
}

async function storedOf(
  db: SupabaseClient,
  ruled: readonly TeamRoster[],
  clubbed: readonly TeamRoster[],
): Promise<Stored> {
  const teamIds = ruled.map((roster) => roster.teamId);
  const ratings = await readEveryRowOfListOrFault<RatingRow>(
    'a paged read of team_member_ratings',
    teamIds,
    (piece) => db.from('team_member_ratings').select(RATING_SELECT).in('team_id', piece),
  );
  const accepted = await readEveryRowOfListOrFault<AcceptanceRow>(
    'a paged read of team_rule_exceptions',
    teamIds,
    (piece) => db.from('team_rule_exceptions').select(ACCEPTANCE_SELECT).in('team_id', piece),
  );
  const personIds = [
    ...new Set(clubbed.flatMap((roster) => roster.members.map((member) => member.personId))),
  ];
  const clubRows = await readEveryRowOfListOrFault<ClubRow>(
    'a paged read of persons',
    personIds,
    (piece) => db.from('persons').select(CLUB_SELECT).in('id', piece),
  );
  return {
    frozen: byTeam(ratings, (row) => ({
      personId: row.person_id,
      weapon: row.weapon,
      rating: row.rating === null ? null : Number(row.rating),
    })),
    acceptances: byTeam(accepted, (row) => ({
      kind: row.kind,
      status: row.status,
      rosterKey: row.roster_key,
      ruleKey: row.rule_key,
    })),
    clubs: new Map(clubRows.map((row) => [row.id, row.club_id])),
  };
}

/**
 * The composition of each roster, by team id: null for a team of a Tournament with no rule. The
 * size lock (Call 36) is read only for a team whose `size` rule breaks: one `matches` read for it.
 * A failed read is `databaseFailed`'s answer, never "no rule".
 */
export async function compositionsOf(
  db: SupabaseClient,
  rosters: readonly TeamRoster[],
): Promise<Map<string, TeamComposition | null>> {
  const compositions = new Map<string, TeamComposition | null>();
  if (rosters.length === 0) return compositions;
  const tournaments = await tournamentsOf(db, rosters);
  const rulesOf = (roster: TeamRoster) => tournaments.get(roster.tournamentId)?.rules ?? null;
  const ruled = rosters.filter((roster) => (rulesOf(roster)?.length ?? 0) > 0);
  // A list that cannot be read (null) holds no Club rule: nothing more is read for it (Call 10).
  const clubbed = rosters.filter((roster) => rulesOf(roster)?.some(isClubRule) === true);
  const stored = await storedOf(db, ruled, clubbed);
  for (const roster of rosters) {
    const rules = rulesOf(roster);
    const facts = teamFactsOf({
      tournament: tournaments.get(roster.tournamentId)?.tournament ?? {
        weapon: null,
        ruleset_config: null,
      },
      size: roster.size,
      seats: roster.members.flatMap((member) =>
        member.position === null ? [] : [{ position: member.position, personId: member.personId }],
      ),
      reserves: roster.members
        .filter((member) => member.position === null)
        .map((member) => member.personId),
      clubs: clubbed.includes(roster) ? stored.clubs : undefined,
      frozen: stored.frozen.get(roster.teamId) ?? [],
      fresh: new Map(),
    });
    const sizeLocked = sizeBreaksOf(rules, facts) && (await isTeamSizeLocked(db, roster.teamId));
    compositions.set(
      roster.teamId,
      compositionOf(rules, facts, stored.acceptances.get(roster.teamId) ?? [], sizeLocked),
    );
  }
  return compositions;
}

/**
 * One team's composition from `compositionsOf`'s answer. A team missing from it is a fault, said
 * aloud: read as null it would say "this Tournament has no rule", and a team that breaks one
 * would show no finding.
 */
export function compositionFor(
  compositions: ReadonlyMap<string, TeamComposition | null>,
  teamId: string,
): TeamComposition | null {
  const composition = compositions.get(teamId);
  if (composition === undefined) throw new Error(`compositionsOf did not judge team ${teamId}`);
  return composition;
}
