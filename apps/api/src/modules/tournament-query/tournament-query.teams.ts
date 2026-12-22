import type { TeamOutStatus } from '@myclash/types/team-out';
import type { RosterMember, TeamRoster } from '../teams/team-roster-read';
import { contains, namedBest } from './tournament-query.names';
import { formatMetric, ranked, type RankOptions, type StatLine } from './tournament-query.stats';
import type { ToolResult } from './tournament-query.types';
import {
  columnWords,
  cutNotes,
  empty,
  entrantWords,
  metricWords,
  minMatchesNotes,
  severalPeople,
  table,
  type QueryKey,
  type QueryWords,
} from './tournament-query.words';

/**
 * The query tools' answers in a team Tournament (ruling 1110): the team is the entrant. A team has
 * a name and named members (`teamRostersOf`: a Seat or a Reserve, one Captain); it has no club and
 * no country. Its status is in or out of the Tournament (`outStatus`, read by the roster reader
 * through `teamOutStatusOf`; rulings 1337, 1341). A team Match gives no personal stats, so a member
 * is never answered with her team's numbers: she leads to her team.
 */

/** The word of an out team's status in its cell: French words it for « une équipe ». */
const OUT_WORDS = {
  withdrawn: 'queryAnswers.cell.teamWithdrawn',
  disqualified: 'queryAnswers.cell.teamDisqualified',
} as const satisfies Record<TeamOutStatus, QueryKey>;

/** The entrant a tool's text names, its side key and name, or the answer that says why not. */
export type NamedEntrant =
  { side: string; name: string; notes?: string[] } | { answer: ToolResult };

/** A named member and the team she sits on. */
interface Seated {
  member: RosterMember;
  team: TeamRoster;
}

/**
 * `find_fighters` in a team Tournament: one row per named member under her team (Team, Member,
 * Place), a team with no named member one row of its own. `name_contains` matches a team (all its
 * members) or a member (her row, which shows her team). The status `eliminated` keeps the teams out
 * of the Tournament, `active` the others; an out team stays listed otherwise, its cell marked with
 * its word (Call 96, ruling 1343). A club or a country is asked of a team that has none: the answer
 * is empty and says so. When `max` cuts the list, the notes say how many rows and teams there are in
 * all: without them, 50 rows of 80 read as every team of the Tournament.
 */
export function teamListing(
  rosters: TeamRoster[],
  args: Record<string, unknown>,
  max: number,
  t: QueryWords,
): ToolResult {
  if (args['club_name'] || args['country']) {
    return empty(t, 'queryAnswers.note.teamNoClub', 'find_fighters', args);
  }
  const text = String(args['name_contains'] ?? '').trim();
  const col = columnWords(t);
  const found = rosters
    .filter((team) => hasStatus(team, args['status']))
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((of) => listedRows(of, text, t).map((row) => ({ ...row, of })));
  const rows = found
    .slice(0, max)
    .map((row) => ({ [col.team]: row.team, [col.member]: row.member, [col.place]: row.place }));
  if (rows.length === 0) return empty(t, 'queryAnswers.empty.teams', 'find_fighters', args);
  return table(
    t('queryAnswers.title.matchingTeams'),
    [col.team, col.member, col.place],
    rows,
    'find_fighters',
    args,
    rows.length < found.length ? cutTeamNotes(found, max, t) : undefined,
  );
}

/**
 * The notes of the rows `found`, cut at `max`: how many rows and teams there are in all, and the last
 * team listed when more of its rows are past the cut.
 */
function cutTeamNotes(found: Array<{ of: TeamRoster }>, max: number, t: QueryWords): string[] {
  const teams = new Set(found.map((row) => row.of)).size;
  const said = [t('queryAnswers.note.cutTeams', { shown: max, total: found.length, teams })];
  const last = found[max - 1]!.of;
  if (last === found[max]!.of) said.push(t('queryAnswers.note.cutLastTeam', { team: last.name }));
  return cutNotes(t, said, max);
}

/** `find_fighters`' `status` of a team: `eliminated` = out, `active` = in, else any. */
function hasStatus(team: TeamRoster, status: unknown): boolean {
  if (status === 'eliminated') return team.outStatus !== null;
  if (status === 'active') return team.outStatus === null;
  return true;
}

function listedRows(team: TeamRoster, text: string, t: QueryWords) {
  const whole = text === '' || contains(team.name, text);
  const members = whole ? team.members : team.members.filter((m) => contains(m.name, text));
  const cell = teamCell(team, t);
  if (whole && members.length === 0) return [{ team: cell, member: '', place: '' }];
  const unnamed = entrantWords(t, 'team').unnamed;
  return members.map((member) => ({
    team: cell,
    member: member.name || unnamed,
    place: placeOf(member, t),
  }));
}

/** A team's cell: its name, and its word when it is out ("Lyon Blades (withdrawn)"). */
function teamCell(team: TeamRoster, t: QueryWords): string {
  if (team.outStatus === null) return team.name;
  return t('queryAnswers.cell.teamOut', { team: team.name, status: t(OUT_WORDS[team.outStatus]) });
}

/** A member's place on her team: her Seat or Reserve, and Captain when she is. */
function placeOf(member: RosterMember, t: QueryWords): string {
  const seat =
    member.position === null
      ? t('queryAnswers.cell.reserve')
      : t('queryAnswers.cell.seat', { n: member.position });
  return member.captain ? t('queryAnswers.cell.captain', { place: seat }) : seat;
}

/**
 * The team `fighter` names in `get_fighter_stats` and `find_matches`: a team by its name first.
 * Else a member: for her stats, no card, a note naming her team (no personal stats from team
 * bouts); for Matches, her team's, with that note. Members of several teams ask again. Several
 * members get one note for all, never one each: the answer lists them.
 */
export function teamNamed(
  rosters: TeamRoster[],
  toolName: 'get_fighter_stats' | 'find_matches',
  args: Record<string, unknown>,
  t: QueryWords,
): NamedEntrant {
  const text = String(args['fighter'] ?? '').trim();
  const teams = namedBest(rosters, (team) => team.name, text);
  if (teams.length === 1) return { side: teams[0]!.teamId, name: teams[0]!.name };
  if (teams.length > 1) {
    const team = t('queryAnswers.column.team');
    const items = teams.map((one) => ({ label: one.name, value: team }));
    return {
      answer: severalPeople(t, 'queryAnswers.title.severalTeams', items, text, toolName, args),
    };
  }
  const seated = namedBest(seatsOf(rosters), (seat) => seat.member.name, text);
  if (seated.length === 0) return { answer: empty(t, 'queryAnswers.empty.teams', toolName, args) };
  const several = seated.length > 1;
  if (toolName === 'get_fighter_stats') {
    const note = several
      ? t('queryAnswers.note.noPersonalStatsSeveral')
      : noteOf(t, 'queryAnswers.note.noPersonalStats', seated[0]!);
    return { answer: membersAnswer(seated, text, [note], toolName, args, t) };
  }
  const theirTeams = [...new Set(seated.map((seat) => seat.team))];
  if (theirTeams.length > 1) {
    const notes = [t('queryAnswers.note.askPrecise')];
    return { answer: membersAnswer(seated, text, notes, toolName, args, t) };
  }
  const { teamId, name } = theirTeams[0]!;
  const note = several
    ? t('queryAnswers.note.membersMatches', { team: name })
    : noteOf(t, 'queryAnswers.note.memberMatches', seated[0]!);
  return { side: teamId, name, notes: [note] };
}

function seatsOf(rosters: TeamRoster[]): Seated[] {
  return rosters.flatMap((team) => team.members.map((member) => ({ member, team })));
}

function noteOf(
  t: QueryWords,
  key: 'queryAnswers.note.noPersonalStats' | 'queryAnswers.note.memberMatches',
  seat: Seated,
) {
  return t(key, { name: seat.member.name, team: seat.team.name });
}

/** The members the text names, each with her team. */
function membersAnswer(
  seated: Seated[],
  text: string,
  notes: string[],
  toolName: string,
  args: Record<string, unknown>,
  t: QueryWords,
): ToolResult {
  return {
    render_hint: 'list',
    title: t('queryAnswers.title.membersMatching', { text }),
    items: seated.map((seat) => ({ label: seat.member.name, value: seat.team.name })),
    metadata: { tool_name: toolName, arguments: args, row_count: seated.length, notes },
  };
}

/** `rank_fighters` in a team Tournament: the teams by the metric. A team has no club column. */
export function teamRanking(
  rosters: TeamRoster[],
  stats: Record<string, StatLine>,
  options: RankOptions,
  args: Record<string, unknown>,
  t: QueryWords,
): ToolResult {
  const col = columnWords(t);
  const words = metricWords(t, options.metric, 'team');
  const rows = ranked(rosters, (team) => team.teamId, stats, options).map((row, index) => ({
    [col.rank]: index + 1,
    [col.team]: row.entrant.name,
    [col.matches]: row.stats.matches,
    [col.wins]: row.stats.wins,
    [words.column]: formatMetric(t, row.stats, options.metric),
  }));
  const notes = minMatchesNotes(t, options.minMatches);
  if (rows.length === 0) {
    return empty(t, 'queryAnswers.empty.teamRanking', 'rank_fighters', args, notes);
  }
  return table(
    words.title,
    [col.rank, col.team, col.matches, col.wins, words.column],
    rows,
    'rank_fighters',
    args,
    notes,
  );
}
