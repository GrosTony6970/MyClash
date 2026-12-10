import { Logger } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { GenderCategory } from '@myclash/types/gender';
import { teamRulesOf, type TeamComposition, type TeamRule } from '@myclash/types/team-rules';
import { databaseFailed } from '../../../common/database-failed';
import { readEveryRowOfListOrFault } from '../../../common/read-every-row-in-chunks';
import type { TeamRoster } from '../team-roster-read';
import { isTeamSizeLocked } from '../team-size-lock';
import { compositionOf, sizeBreaksOf, type TeamRuleAcceptance } from './evaluate';
import { teamFactsOf, type FrozenRating, type TeamFacts } from './facts';
import { gendersOfList, isWomenRule } from './gender-facts';
import {
  acceptanceOf,
  frozenRatingOf,
  type AcceptanceRow,
  type FrozenRatingRow,
} from './stored-rows';

/**
 * Each team judged against its Tournament's team rules, for the Teams list and the members
 * write's answer (slice 7a, T4). One read of the Tournaments (none for the members write's answer:
 * its check read the Tournament, Call 43); then, only for the teams of a Tournament that holds a
 * rule (Call 17), their frozen ratings and their acceptances; only for a Tournament that holds a
 * Club rule, the members' Clubs; and only for one that holds a women rule, their genders (slice 7b,
 * a read of its own: `gender-facts.ts`). A Tournament with no rule reads nothing more, and its
 * teams answer null. A stored list that cannot be read reads nothing more either: its teams answer
 * "missing data" (Call 10).
 *
 * The reads are not one transaction: a save between two of them shows a mixed verdict for one
 * read, and the next read is whole (the plan's race 6).
 */

const logger = new Logger('TeamCompositionRead');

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

interface RatingRow extends FrozenRatingRow, Record<string, unknown> {
  id: string;
  team_id: string;
}

interface ExceptionRow extends AcceptanceRow, Record<string, unknown> {
  id: string;
  team_id: string;
}

interface ClubRow extends Record<string, unknown> {
  id: string;
  club_id: string | null;
}

/** A Tournament as the judge reads it: its rules (null: cannot be read) and the facts' columns. */
export interface RulesOf {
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

/** A rule that reads the members' Clubs: the Clubs are read only for one (here and at a save). */
export const isClubRule = (rule: TeamRule) =>
  rule.kind === 'club_same' || rule.kind === 'club_mixed';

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
  genders: Map<string, GenderCategory | null>;
}

/** Every member of the rosters, once. */
const membersOf = (rosters: readonly TeamRoster[]) => [
  ...new Set(rosters.flatMap((roster) => roster.members.map((member) => member.personId))),
];

/**
 * The one place that says who holds a seat: a member with a position is a Slot holder, with her
 * seat; one with none is a Reserve (ruling 1222). The facts and the gender read both split here.
 */
function seatsAndReservesOf(roster: TeamRoster) {
  const seats: { position: number; personId: string }[] = [];
  const reserves: string[] = [];
  for (const { position, personId } of roster.members) {
    if (position === null) reserves.push(personId);
    else seats.push({ position, personId });
  }
  return { seats, reserves };
}

/** Every Slot holder of the rosters, once: the women rule never reads a Reserve (ruling 1222). */
const seatHoldersOf = (rosters: readonly TeamRoster[]) => [
  ...new Set(
    rosters.flatMap((roster) => seatsAndReservesOf(roster).seats.map((seat) => seat.personId)),
  ),
];

async function storedOf(
  db: SupabaseClient,
  ruled: readonly TeamRoster[],
  clubbed: readonly TeamRoster[],
  womaned: readonly TeamRoster[],
): Promise<Stored> {
  const teamIds = ruled.map((roster) => roster.teamId);
  const ratings = await readEveryRowOfListOrFault<RatingRow>(
    'a paged read of team_member_ratings',
    teamIds,
    (piece) => db.from('team_member_ratings').select(RATING_SELECT).in('team_id', piece),
  );
  const accepted = await readEveryRowOfListOrFault<ExceptionRow>(
    'a paged read of team_rule_exceptions',
    teamIds,
    (piece) => db.from('team_rule_exceptions').select(ACCEPTANCE_SELECT).in('team_id', piece),
  );
  const clubRows = await readEveryRowOfListOrFault<ClubRow>(
    'a paged read of persons',
    membersOf(clubbed),
    (piece) => db.from('persons').select(CLUB_SELECT).in('id', piece),
  );
  return {
    frozen: byTeam(ratings, frozenRatingOf),
    acceptances: byTeam(accepted, acceptanceOf),
    clubs: new Map(clubRows.map((row) => [row.id, row.club_id])),
    genders: await gendersOfList(db, seatHoldersOf(womaned)),
  };
}

/** A team judged: its composition, and what it was judged on ("Accept as it is" keys on it, T7). */
export interface TeamJudgement {
  /** Null: the stored list cannot be read (Call 10). */
  rules: TeamRule[] | null;
  facts: TeamFacts;
  /** The team's stored acceptances. */
  acceptances: TeamRuleAcceptance[];
  sizeLocked: boolean;
  /** Null for a team of a Tournament with no rule (Call 17). */
  composition: TeamComposition | null;
}

/**
 * The composition of each roster, by team id: null for a team of a Tournament with no rule. The
 * size lock (Call 36) is read only for a team whose `size` rule breaks: one `matches` read for it.
 * A failed read is `databaseFailed`'s answer, never "no rule".
 *
 * `read`: the rosters' Tournaments as a caller already read them (the members write's answer, Call
 * 43: its check read the Tournament, so the answer does not read it again). Absent, they are read.
 */
export async function compositionsOf(
  db: SupabaseClient,
  rosters: readonly TeamRoster[],
  read?: ReadonlyMap<string, RulesOf>,
): Promise<Map<string, TeamComposition | null>> {
  const judgements = await judgementsOf(db, rosters, read);
  return new Map([...judgements].map(([teamId, judged]) => [teamId, judged.composition]));
}

/** `compositionsOf`'s reads and judge, with what each team was judged on. */
export async function judgementsOf(
  db: SupabaseClient,
  rosters: readonly TeamRoster[],
  read?: ReadonlyMap<string, RulesOf>,
): Promise<Map<string, TeamJudgement>> {
  const judgements = new Map<string, TeamJudgement>();
  if (rosters.length === 0) return judgements;
  const tournaments = read ?? (await tournamentsOf(db, rosters));
  // A Tournament deleted between the rosters' read and its own: its teams cannot be judged.
  const lost = rosters.filter((roster) => !tournaments.has(roster.tournamentId));
  if (lost.length > 0) {
    logger.warn(
      `the team rules of ${lost.length} team(s) were not checked: their Tournament was not read`,
    );
  }
  const rulesOf = (roster: TeamRoster) => tournaments.get(roster.tournamentId)?.rules ?? null;
  const ruled = rosters.filter((roster) => (rulesOf(roster)?.length ?? 0) > 0);
  // A list that cannot be read (null) holds no Club or women rule: nothing more is read (Call 10).
  const clubbed = rosters.filter((roster) => rulesOf(roster)?.some(isClubRule) === true);
  const womaned = rosters.filter((roster) => rulesOf(roster)?.some(isWomenRule) === true);
  const stored = await storedOf(db, ruled, clubbed, womaned);
  for (const roster of rosters) {
    const rules = rulesOf(roster);
    const facts = teamFactsOf({
      tournament: tournaments.get(roster.tournamentId)?.tournament ?? {
        weapon: null,
        ruleset_config: null,
      },
      size: roster.size,
      ...seatsAndReservesOf(roster),
      clubs: clubbed.includes(roster) ? stored.clubs : undefined,
      genders: womaned.includes(roster) ? stored.genders : undefined,
      frozen: stored.frozen.get(roster.teamId) ?? [],
      fresh: new Map(),
    });
    const sizeLocked = sizeBreaksOf(rules, facts) && (await isTeamSizeLocked(db, roster.teamId));
    const acceptances = stored.acceptances.get(roster.teamId) ?? [];
    const composition = compositionOf(rules, facts, acceptances, sizeLocked);
    judgements.set(roster.teamId, { rules, facts, acceptances, sizeLocked, composition });
  }
  return judgements;
}

/**
 * One team's entry of `compositionsOf`'s (or `judgementsOf`'s) answer. A team missing from it is a
 * fault, said aloud: read as null it would say "this Tournament has no rule", and a team that
 * breaks one would show no finding.
 */
export function compositionFor<T>(judged: ReadonlyMap<string, T>, teamId: string): T {
  const entry = judged.get(teamId);
  if (entry === undefined) throw new Error(`The team rules' judgement holds no team ${teamId}`);
  return entry;
}
