/**
 * A team Tournament as Claude's tools and drafts of its teams find it (slice S9): seeded rows, read by the
 * real owners of the teams, and the double of `save_teams` played on the same rows. Lyon A holds Marc,
 * Paul and Hugo with Anna in reserve and Marc as Captain; Paris B holds Léa and Tom, with seat 3 empty.
 * Teams of 3. Nils, the two Jean Martin and Zoé are on no team. Made-up names.
 */
import { FFAMHE_FORFEIT_RULES } from '@myclash/types/forfeit-rules';
import type { SupabaseRow, TableSeed } from '../../common/testing/supabase-chain';
import { HemaRatingsService } from '../hema-ratings/hema-ratings.service';
import type { SupabaseService } from '../supabase/supabase.service';
import type { RosterTables } from '../teams/roster-write.fixtures';
import { teamsWrite } from '../teams/save-teams.fixtures';
import { FormatProgressService } from '../format-progress/format-progress.service';
import { FrozenResultsGuard } from '../matches/frozen-results.guard';
import { TournamentCompletionService } from '../tournament-completion/tournament-completion.service';
import { TeamCompositionService } from '../teams/team-composition.service';
import { TeamDrawService } from '../teams/team-draw.service';
import { TeamRostersService } from '../teams/team-rosters.service';
import { TeamStatusService } from '../teams/team-status.service';
import { snapshotOf } from '../teams/teams.members.composition.fixtures';
import { TeamsService } from '../teams/teams.service';

const uuid = (block: string, n: number) =>
  `${block}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const PEOPLE = {
  marc: ['Marc', 'Duval', 'Lyon AMHE'],
  paul: ['Paul', 'Petit', 'Lyon AMHE'],
  hugo: ['Hugo', 'Blanc', 'Lyon AMHE'],
  anna: ['Anna', 'Costa', 'Lyon AMHE'],
  lea: ['Léa', 'Roux', 'Paris Escrime'],
  tom: ['Tom', 'Berger', 'Paris Escrime'],
  nils: ['Nils', 'Faure', 'Paris Escrime'],
  zoe: ['Zoé', 'Lambert', null],
  jeanLyon: ['Jean', 'Martin', 'Lyon AMHE'],
  jeanParis: ['Jean', 'Martin', 'Paris Escrime'],
} as const;
export type Who = keyof typeof PEOPLE;
const NAMES = Object.keys(PEOPLE) as Who[];
export const P = Object.fromEntries(
  NAMES.map((who, index) => [who, uuid('d', index + 1)]),
) as Record<Who, string>;

export const LYON_A = uuid('a', 101);
export const PARIS_B = uuid('a', 102);

/** The phases of the Tournament: its Pools, then its bracket. */
export const POOL_PHASE = uuid('c', 101);
export const BRACKET_PHASE = uuid('c', 102);
const POOL = uuid('c', 103);
const PENALTY_RULES = {
  id: 'built-in',
  built_in: true,
  owner_organization_id: null,
  first_black_card_forfeit: 'match',
  second_black_card_forfeit: 'tournament',
};

/** A Match of the Pools, red against blue, not fought unless `over` says so. */
export const boutOf = (
  id: string,
  red: string,
  blue: string,
  over: SupabaseRow = {},
): SupabaseRow => ({
  id,
  phase_id: POOL_PHASE,
  swiss_round_id: null,
  pool_id: POOL,
  red_registration_id: null,
  red_team_id: red,
  blue_registration_id: null,
  blue_team_id: blue,
  red_score: 0,
  blue_score: 0,
  status: 'scheduled',
  winner_registration_id: null,
  winner_team_id: null,
  ended_at: null,
  end_reason: null,
  started_at: null,
  ...over,
});

/** The forfeit that the status of `team` wrote on a Match, won by `winner`. */
export const forfeitOf = (matchId: string, team: string, winner: string): SupabaseRow => ({
  id: `f-${matchId}`,
  match_id: matchId,
  forfeiting_registration_id: null,
  forfeiting_team_id: team,
  winner_registration_id: null,
  winner_team_id: winner,
  reason: 'voluntary',
  auto_created: true,
  previous_match_state: { status: 'scheduled', winner_team_id: null },
  resulting_match_state: {
    ...{ status: 'completed', red_score: 0, blue_score: 0, end_reason: null, ended_at: null },
    ...{ winner_registration_id: null, winner_team_id: winner },
  },
  replaced_at: null,
  voided_at: null,
  voided_by_return: false,
});

/** A third team, with nobody on it. */
export const NICE = uuid('a', 103);
export const teamOf = (id: string, name: string, over: SupabaseRow = {}): SupabaseRow => ({
  ...{ id, name, slug: name.toLowerCase(), size: 3, seed: null, color: null, logo_url: null },
  ...{ out_status: null, out_since: null, team_slots: [] },
  ...over,
});

/** `Paul Petit`, with their club for a Jean Martin, as a stored draft names them. */
export const person = (who: Who) => {
  const [given, family, club] = PEOPLE[who];
  const shared = given === 'Jean' ? { club } : {};
  return { personId: P[who], name: `${given} ${family}`, ...shared };
};

const slotOf = (personId: string, position: number | null, captain = false): SupabaseRow => {
  const [given_name, family_name] = PEOPLE[NAMES.find((who) => P[who] === personId)!];
  return {
    id: `slot-${personId}`,
    position,
    person_id: personId,
    is_captain: captain,
    retired_at: null,
    persons: { given_name, family_name, global_person_id: `g-${personId}`, hema_ratings_id: null },
  };
};

export interface TeamSeed {
  seats: (Who | null)[];
  reserves?: Who[];
  captain?: Who;
  over?: SupabaseRow;
}
const LYON: TeamSeed = { seats: ['marc', 'paul', 'hugo'], reserves: ['anna'], captain: 'marc' };
const PARIS: TeamSeed = { seats: ['lea', 'tom'] };

export interface TeamWorld {
  eventId: string;
  tournamentId: string;
  /** Columns of the Tournament over teams of 3, longsword, no team rule and no cap. */
  tournament?: SupabaseRow;
  lyon?: TeamSeed;
  paris?: TeamSeed;
  /** More teams, as rows. */
  teams?: SupabaseRow[];
  matches?: SupabaseRow[];
  /** The forfeits of the Matches. */
  forfeits?: SupabaseRow[];
  /** The forfeit rules of the penalty ruleset; FFAMHE's by default. */
  forfeitRules?: object;
  /** The bracket holds teams: Paris B, or the one of this id. */
  bracketFilled?: boolean | string;
  /** A Pool of the Tournament holds a team. */
  drawn?: boolean;
  /** The Pools that Lyon A is in, by name: the Tournament is drawn. */
  pools?: string[];
  /** Who is on the referee list of the Event. */
  referees?: Who[];
  /** The longsword ratings of today, by person: each of them has a HEMA Ratings id. None: no snapshot. */
  rated?: Partial<Record<Who, number>>;
  /** Columns of a person over their row. */
  people?: Partial<Record<Who, SupabaseRow>>;
  exceptions?: SupabaseRow[];
}

function personRow(who: Who, { eventId, people, rated }: TeamWorld): SupabaseRow {
  const [given_name, family_name, club] = PEOPLE[who];
  return {
    id: P[who],
    event_id: eventId,
    given_name,
    family_name,
    club_id: club,
    clubs: club ? { name: club } : null,
    hema_ratings_id: rated?.[who] === undefined ? null : `h-${who}`,
    gender_category: null,
    claimed_by_user_id: null,
    global_person_id: `g-${P[who]}`,
    global_persons: null,
    ...people?.[who],
  };
}

const tournamentRow = ({ eventId, tournamentId, tournament }: TeamWorld): SupabaseRow => ({
  id: tournamentId,
  event_id: eventId,
  slug: 'team-open',
  name: 'Team Open',
  status: 'published',
  entrant_kind: 'team',
  weapon: 'longsword',
  team_rules: [],
  ruleset_config: {},
  team_default_size: 3,
  max_participants: null,
  seat_weapons: [],
  penalty_ruleset_id: null,
  forfeit_rules: null,
  format_json: null,
  events: { id: eventId, status: 'published', event_kind: 'standard' },
  phases: [],
  ...tournament,
});

function rowsOf(world: TeamWorld): RosterTables {
  const { tournamentId } = world;
  const teamRow = (id: string, name: string, slug: string, seed: TeamSeed): SupabaseRow => ({
    id,
    tournament_id: tournamentId,
    name,
    slug,
    size: 3,
    seed: null,
    color: null,
    logo_url: null,
    out_status: null,
    out_since: null,
    team_slots: [
      ...seed.seats.flatMap((who, at) =>
        who ? [slotOf(P[who], at + 1, seed.captain === who)] : [],
      ),
      ...(seed.reserves ?? []).map((who) => slotOf(P[who], null, seed.captain === who)),
    ],
    ...seed.over,
  });
  return {
    tournaments: [tournamentRow(world)],
    teams: [
      teamRow(LYON_A, 'Lyon A', 'lyon-a', world.lyon ?? LYON),
      teamRow(PARIS_B, 'Paris B', 'paris-b', world.paris ?? PARIS),
      ...(world.teams ?? []).map((team) => ({ tournament_id: tournamentId, ...team })),
    ],
    persons: NAMES.map((who) => personRow(who, world)),
    ratings: [],
    exceptions: [...(world.exceptions ?? [])],
  };
}

/** `draw_teams` (0326) over the rows: each team it is sent, all of them or none. */
const drawWrite = (rows: RosterTables) => (args: SupabaseRow) => {
  const made = (args['p_teams'] as SupabaseRow[]).map(({ members, ratings: _, ...team }, at) => ({
    ...team,
    id: uuid('b', at + 1),
    tournament_id: args['p_tournament_id'],
    color: null,
    logo_url: null,
    out_status: null,
    team_slots: (members as { person_id: string; position: number }[]).map((member) =>
      slotOf(member.person_id, member.position),
    ),
  }));
  rows.teams.push(...made);
  return { data: made.map(({ id }) => id) as never, error: null };
};

/** The functions of the database that write teams, over the rows. */
const rpcsOver = (rows: RosterTables) => ({
  save_teams: teamsWrite(rows, slotOf),
  draw_teams: drawWrite(rows),
  // 0304's: a row for each rating it is sent, and how many.
  refresh_team_member_ratings: (args: SupabaseRow) => {
    const sent = args['p_ratings'] as SupabaseRow[];
    const written = sent.map((one, at) => ({ id: `r-${at}`, ...one }));
    rows.ratings.splice(0, rows.ratings.length, ...written);
    return { data: written.length as never, error: null };
  },
});

/** The Matches: the count of those left filters them by the Tournament of their phase. */
const matchRows = ({ matches, tournamentId }: TeamWorld) =>
  (matches ?? []).map((one) => ({ 'phases.tournament_id': tournamentId, ...one }));

/** The slot of the bracket that holds a team, with the column of its phase that a read filters on. */
const slotRows = ({ bracketFilled, tournamentId }: TeamWorld) => {
  if (!bracketFilled) return [];
  const team_a_id = bracketFilled === true ? PARIS_B : bracketFilled;
  return [{ id: 'slot-1', 'phases.tournament_id': tournamentId, team_a_id, team_b_id: null }];
};

/** The tables of a world, for a Supabase double, and `save_teams` and `draw_teams` over the same rows. */
export function teamTables(world: TeamWorld) {
  const rows = rowsOf(world);
  const tables: Record<string, TableSeed> = {
    tournaments: { rows: rows.tournaments },
    teams: { rows: rows.teams },
    persons: { rows: rows.persons },
    team_member_ratings: { rows: rows.ratings },
    team_rule_exceptions: { rows: rows.exceptions },
    pools: { rows: [{ id: POOL, phase_id: POOL_PHASE, tier: null }] },
    matches: { rows: matchRows(world) },
    team_slots: { rows: [] },
    // Canned: the reads of a drawn Tournament filter on an embed, which a seeded table does not model.
    pool_members: {
      data: [
        ...(world.drawn ? [{ team_id: LYON_A }] : []),
        ...(world.pools ?? []).map((name) => ({ team_id: LYON_A, pools: { name } })),
      ],
      error: null,
    },
    bracket_slots: { rows: slotRows(world) },
    phases: {
      rows: [
        { id: POOL_PHASE, tournament_id: world.tournamentId, type: 'pool', round: null },
        { id: BRACKET_PHASE, tournament_id: world.tournamentId, type: 'single_elim', round: null },
      ],
    },
    match_forfeits: {
      rows: (world.forfeits ?? []).map((one) => ({ tournament_id: world.tournamentId, ...one })),
    },
    penalty_rulesets: {
      rows: [{ ...PENALTY_RULES, forfeit_rules: world.forfeitRules ?? FFAMHE_FORFEIT_RULES }],
    },
    platform_roles: { rows: [] },
    hema_ratings_snapshots: world.rated ? snapshotOf(world.rated as never) : { rows: [] },
    weapon_catalog: {
      rows: [{ name: 'Longsword', active: true, hema_ratings_names: ['longsword'] }],
    },
    event_referees: {
      rows: (world.referees ?? []).map((who) => ({
        id: `ref-${who}`,
        event_id: world.eventId,
        person_id: `g-${P[who]}`,
      })),
    },
  };
  return { rows, tables, rpcs: rpcsOver(rows) };
}

/** The real owners of the teams, over a double of the database. */
export function teamOwners(service: unknown) {
  const supabase = { service } as SupabaseService;
  const ratings = new HemaRatingsService(supabase);
  return {
    teams: new TeamsService(supabase, ratings),
    teamRosters: new TeamRostersService(supabase, ratings),
    teamDraw: new TeamDrawService(supabase, ratings),
    teamComposition: new TeamCompositionService(supabase, ratings),
    // Its checks and refusals; what a press does to the Matches is its own tests'.
    teamStatus: new TeamStatusService(
      supabase,
      ...([undefined, undefined, undefined] as never as [never, never, never]),
      new FrozenResultsGuard(supabase, {} as never),
      new TournamentCompletionService(supabase, {} as never, new FormatProgressService(supabase)),
    ),
  };
}
