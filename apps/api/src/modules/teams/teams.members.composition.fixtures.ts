import type { ShownFinding } from '@myclash/types/team-rules';
import type { RosterAsRead } from '@myclash/types/team-view';
import {
  mockSupabase,
  type ChainResult,
  type RpcAnswer,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { HemaRatingsService } from '../hema-ratings/hema-ratings.service';
import { rosterKeyOf } from './composition/keys';
import type { ReplaceTeamMembersDto } from './dto/teams.dto';
import { rosterWrite } from './roster-write.fixtures';
import { teamsWrite } from './save-teams.fixtures';
import { TeamCompositionService } from './team-composition.service';
import { TeamRostersService } from './team-rosters.service';
import { TeamsService } from './teams.service';

/**
 * A team Tournament for the composition stories (slice 7a: the members write T6, "Accept as it is"
 * T7, "Refresh ratings" T8): its Persons, their Clubs and HEMA Ratings ids, a ratings snapshot, and
 * `replace_team_members` (`roster-write.fixtures.ts`) and `refresh_team_member_ratings` played on the
 * seeded rows, so the answer read after a write shows what it stored.
 * Invented first names; a HEMA Ratings id is `h-` and the name.
 */

type Row = Record<string, unknown>;

export const EV = '11111111-1111-4111-8111-111111111111';
export const T = '55555555-5555-4555-8555-555555555555';
export const LYON = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const PARIS = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export const NANTES = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
export const OTHER = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
export const USER = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

const uuid = (digit: string) =>
  `${digit.repeat(8)}-${digit.repeat(4)}-4${digit.repeat(3)}-8${digit.repeat(3)}-${digit.repeat(12)}`;

/** Each Person of the Event: her id, her Club. */
const PEOPLE = {
  anna: { id: uuid('1'), club: 'club-lyon' },
  ben: { id: uuid('2'), club: 'club-lyon' },
  chloe: { id: uuid('3'), club: 'club-lyon' },
  david: { id: uuid('4'), club: 'club-lyon' },
  eva: { id: uuid('5'), club: 'club-lyon' },
  dora: { id: uuid('6'), club: 'club-lyon' },
  paul: { id: uuid('7'), club: 'club-paris' },
  rose: { id: uuid('8'), club: 'club-paris' },
  victor: { id: uuid('9'), club: 'club-lille' },
  hugo: { id: uuid('a'), club: 'club-nantes' },
  ines: { id: uuid('b'), club: 'club-nantes' },
  farid: { id: uuid('c'), club: 'club-nantes' },
  zoe: { id: uuid('f'), club: 'club-lyon' },
} as const;
export type Name = keyof typeof PEOPLE;
export const P = Object.fromEntries(
  Object.entries(PEOPLE).map(([name, person]) => [name, person.id]),
) as Record<Name, string>;
const nameOf = (personId: string) =>
  Object.keys(PEOPLE).find((name) => P[name as Name] === personId) ?? 'Nobody';
/** Zoé has no HEMA Ratings id: she is unrated whatever the snapshot says. */
const hemaIdOf = (name: string) => (name === 'zoe' ? null : `h-${name}`);

const slotOf = (personId: string, position: number | null, captain = false) => ({
  id: `slot-${personId}`,
  position,
  person_id: personId,
  is_captain: captain,
  retired_at: null,
  persons: {
    given_name: nameOf(personId),
    family_name: 'Test',
    global_person_id: null,
    hema_ratings_id: hemaIdOf(nameOf(personId)),
  },
});

/** A team: its size, its Slot holders (`seats[i]` holds seat `i + 1`) and its Reserves. */
export interface TeamSeed {
  id: string;
  size: number;
  seats: Name[];
  reserves?: Name[];
  /** Its word while it is out of the Tournament. */
  out?: 'withdrawn' | 'disqualified';
}

const teamRow = (team: TeamSeed) => ({
  id: team.id,
  tournament_id: T,
  name: { [LYON]: 'Lyon', [PARIS]: 'Paris', [NANTES]: 'Nantes' }[team.id] ?? 'Other',
  slug: team.id.slice(0, 8),
  size: team.size,
  seed: null,
  color: null,
  logo_url: null,
  out_status: team.out ?? null,
  team_slots: [
    ...team.seats.map((name, index) => slotOf(P[name], index + 1)),
    ...(team.reserves ?? []).map((name) => slotOf(P[name], null)),
  ],
});

/** A frozen rating of a team's member. */
export const frozen = (team: string, name: Name, weapon: string, rating: number | null) => ({
  id: `r-${team}-${name}`,
  team_id: team,
  person_id: P[name],
  weapon,
  rating,
});

/** A snapshot of today's ratings, by name, for one weapon: competed today, so never stale. */
export function snapshotOf(ratings: Partial<Record<Name, number>>, weapon = 'longsword') {
  const today = new Date().toISOString().slice(0, 10);
  const fighters = Object.entries(ratings).map(([name, rating]) => ({
    id: `h-${name}`,
    name,
    ratings: [{ weapon, rank: 1, weightedRating: rating, lastCompeted: today }],
  }));
  return { rows: [{ fighters, synced_at: `${today}T03:30:00Z` }] };
}

/**
 * `refresh_team_member_ratings` as 0304 writes (Call 37): a row only for a Person on a live row of
 * a team of the Tournament, a rating of one already there replaced; it answers how many it wrote.
 */
function refreshWrite(teams: Row[], ratings: Row[]) {
  return (args: Record<string, unknown>): ChainResult => {
    let written = 0;
    for (const sent of args['p_ratings'] as Row[]) {
      const team = teams.find(
        (row) => row['id'] === sent['team_id'] && row['tournament_id'] === args['p_tournament_id'],
      );
      const slots = (team?.['team_slots'] ?? []) as Row[];
      if (!slots.some((slot) => slot['person_id'] === sent['person_id'])) continue;
      const own = (r: Row) =>
        r['team_id'] === sent['team_id'] && r['person_id'] === sent['person_id'];
      const row = ratings.find(own);
      if (row) Object.assign(row, { weapon: sent['weapon'], rating: sent['rating'] });
      else ratings.push({ id: `r-new-${String(sent['person_id'])}`, ...sent });
      written += 1;
    }
    return { data: written, error: null };
  };
}

export interface World {
  /** The Tournament's columns over the default: longsword, no rule, no series. */
  tournament?: Row;
  teams: TeamSeed[];
  ratings?: Row[];
  exceptions?: Row[];
  matches?: Row[];
  snapshot?: TableSeed;
  /** `team_slots` rows as a clash read finds them, each with its team's name. */
  seated?: Row[];
  /** What a write of `audit_log` answers ("Accept as it is", T7); taken by default. */
  audit?: ChainResult;
  /** `pool_members` and `bracket_slots` rows ("Refresh ratings" is refused once drawn, T8). */
  pooled?: Row[];
  slotted?: Row[];
  /** A database function's answer in place of the one played on the rows. */
  rpc?: Record<string, RpcAnswer>;
  /** Columns of a Person's row over the default (no gender, not claimed, no profile; slice 7b). */
  people?: Partial<Record<Name, Row>>;
}

/** The Event's Persons: their Club and their HEMA Ratings id. */
const personRows = (people: World['people'] = {}) =>
  Object.entries(PEOPLE).map(([name, person]) => ({
    id: person.id,
    event_id: EV,
    given_name: name,
    family_name: 'Test',
    club_id: person.club,
    hema_ratings_id: hemaIdOf(name),
    gender_category: null,
    claimed_by_user_id: null,
    global_persons: null,
    ...people[name as Name],
  }));

export function setup(world: World) {
  const teams = world.teams.map(teamRow) as Row[];
  const ratings = [...(world.ratings ?? [])];
  const exceptions = [...(world.exceptions ?? [])];
  const persons = personRows(world.people);
  const tournaments: Row[] = [
    {
      id: T,
      event_id: EV,
      entrant_kind: 'team',
      weapon: 'longsword',
      team_rules: [],
      ruleset_config: {},
      ...world.tournament,
    },
  ];
  const tables = { tournaments, teams, persons, ratings, exceptions };
  const db = mockSupabase(
    {
      tournaments: { rows: tournaments },
      teams: { rows: teams },
      persons: { rows: persons },
      team_member_ratings: { rows: ratings },
      team_rule_exceptions: { rows: exceptions },
      matches: { rows: world.matches ?? [] },
      team_slots: { rows: world.seated ?? [] },
      pool_members: { rows: world.pooled ?? [] },
      bracket_slots: { rows: world.slotted ?? [] },
      hema_ratings_snapshots: world.snapshot ?? snapshotOf({}),
      weapon_catalog: { rows: [{ name: 'Longsword', hema_ratings_names: ['Longsword'] }] },
      audit_log: world.audit ?? { data: null, error: null },
    },
    {
      replace_team_members: rosterWrite(tables, slotOf),
      save_teams: teamsWrite(tables, slotOf),
      refresh_team_member_ratings: refreshWrite(teams, ratings),
      ...world.rpc,
    },
  );
  const service = { service: db.service } as never;
  const ratingsRead = new HemaRatingsService(service);
  return {
    db,
    teams: new TeamsService(service, ratingsRead),
    composition: new TeamCompositionService(service, ratingsRead),
    rosters: new TeamRostersService(service, ratingsRead),
    tables,
    exceptions,
  };
}

/** A members body but for the roster it read (`asRead`). */
export type RosterBody = Omit<ReplaceTeamMembersDto, 'expected'>;

/** `team` as the world seeds it, so as a screen just loaded it. */
export function rosterRead(world: World, team: string): RosterAsRead {
  const { size, seats, reserves = [] } = world.teams.find((seed) => seed.id === team)!;
  const member = (name: Name, position: number | null) => ({
    personId: P[name],
    position,
    captain: false,
  });
  const members = [
    ...seats.map((name, index) => member(name, index + 1)),
    ...reserves.map((name) => member(name, null)),
  ];
  return { size, members };
}

/** The body with `expected`: `team` as a screen just loaded it. */
export function asRead(world: World, team: string, body: RosterBody): ReplaceTeamMembersDto {
  const { size, members } = rosterRead(world, team);
  return { ...body, expected: { size, members: [...members] } };
}

/** A members body: `seats[i]` on seat `i + 1`, then the Reserves; no Captain. */
export function bodyOf(size: number, seats: Name[], reserves: Name[] = []): RosterBody {
  return {
    size,
    seats: seats.map((name, index) => ({ position: index + 1, personId: P[name] })),
    reserves: reserves.map((name) => P[name]),
    captainPersonId: null,
  };
}

/** The roster key of a body, as `rosterKeyOf` reads a roster. */
export const rosterKeyOfBody = (body: RosterBody) =>
  rosterKeyOf({
    size: body.size,
    members: [...body.seats, ...body.reserves.map((personId) => ({ position: null, personId }))],
  });

/** A finding as the organiser was shown it, sent back with her acceptance. */
export const shown = (
  kind: ShownFinding['kind'],
  numbers: Record<string, number>,
  personIds: string[] = [],
  status: 'breaks' | 'missing' = 'breaks',
) => ({ kind, status, numbers, personIds });

/** A bout of `team` as red, in `status`. */
export const bout = (team: string, status: string) => ({
  id: `m-${team}-${status}`,
  red_team_id: team,
  blue_team_id: OTHER,
  status,
});

/** The rejection of a promise, or null when it resolved. */
export const rejectionOf = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: unknown) => error,
  );
