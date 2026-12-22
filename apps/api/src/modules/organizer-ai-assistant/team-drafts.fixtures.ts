/**
 * A team Tournament as Claude's tools and drafts of its teams find it (slice S9): seeded rows, read by the
 * real owners of the teams, and the double of `save_teams` played on the same rows. Lyon A holds Marc,
 * Paul and Hugo with Anna in reserve and Marc as Captain; Paris B holds Léa and Tom, with seat 3 empty.
 * Teams of 3. Nils, the two Jean Martin and Zoé are on no team. Made-up names.
 */
import type { SupabaseRow, TableSeed } from '../../common/testing/supabase-chain';
import { HemaRatingsService } from '../hema-ratings/hema-ratings.service';
import type { SupabaseService } from '../supabase/supabase.service';
import type { RosterTables } from '../teams/roster-write.fixtures';
import { teamsWrite } from '../teams/save-teams.fixtures';
import { TeamRostersService } from '../teams/team-rosters.service';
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
  /** A Pool of the Tournament holds a team. */
  drawn?: boolean;
  /** The Pools that Lyon A is in, by name: the Tournament is drawn. */
  pools?: string[];
  /** Columns of a person over their row. */
  people?: Partial<Record<Who, SupabaseRow>>;
  exceptions?: SupabaseRow[];
}

function personRow(who: Who, { eventId, people }: TeamWorld): SupabaseRow {
  const [given_name, family_name, club] = PEOPLE[who];
  return {
    id: P[who],
    event_id: eventId,
    given_name,
    family_name,
    club_id: club,
    clubs: club ? { name: club } : null,
    hema_ratings_id: null,
    gender_category: null,
    claimed_by_user_id: null,
    global_person_id: `g-${P[who]}`,
    global_persons: null,
    ...people?.[who],
  };
}

function rowsOf(world: TeamWorld): RosterTables {
  const { eventId, tournamentId } = world;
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
    team_slots: [
      ...seed.seats.flatMap((who, at) =>
        who ? [slotOf(P[who], at + 1, seed.captain === who)] : [],
      ),
      ...(seed.reserves ?? []).map((who) => slotOf(P[who], null, seed.captain === who)),
    ],
    ...seed.over,
  });
  return {
    tournaments: [
      {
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
        events: { id: eventId, status: 'published', event_kind: 'standard' },
        phases: [],
        ...world.tournament,
      },
    ],
    teams: [
      teamRow(LYON_A, 'Lyon A', 'lyon-a', world.lyon ?? LYON),
      teamRow(PARIS_B, 'Paris B', 'paris-b', world.paris ?? PARIS),
      ...(world.teams ?? []),
    ],
    persons: NAMES.map((who) => personRow(who, world)),
    ratings: [],
    exceptions: [...(world.exceptions ?? [])],
  };
}

/** The tables of a world, for a Supabase double, and `save_teams` over the same rows. */
export function teamTables(world: TeamWorld) {
  const rows = rowsOf(world);
  const tables: Record<string, TableSeed> = {
    tournaments: { rows: rows.tournaments },
    teams: { rows: rows.teams },
    persons: { rows: rows.persons },
    team_member_ratings: { rows: rows.ratings },
    team_rule_exceptions: { rows: rows.exceptions },
    matches: { rows: world.matches ?? [] },
    team_slots: { rows: [] },
    // Canned: the reads of a drawn Tournament filter on an embed, which a seeded table does not model.
    pool_members: {
      data: [
        ...(world.drawn ? [{ team_id: LYON_A }] : []),
        ...(world.pools ?? []).map((name) => ({ team_id: LYON_A, pools: { name } })),
      ],
      error: null,
    },
    bracket_slots: { data: [], error: null },
    hema_ratings_snapshots: { rows: [] },
  };
  return { rows, tables, saveTeams: teamsWrite(rows, slotOf) };
}

/** The real owners of the teams, over a double of the database. */
export function teamOwners(service: unknown) {
  const supabase = { service } as SupabaseService;
  const ratings = new HemaRatingsService(supabase);
  return {
    teams: new TeamsService(supabase, ratings),
    teamRosters: new TeamRostersService(supabase, ratings),
  };
}
