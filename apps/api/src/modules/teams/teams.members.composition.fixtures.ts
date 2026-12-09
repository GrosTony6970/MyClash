import {
  mockSupabase,
  type ChainResult,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { HemaRatingsService } from '../hema-ratings/hema-ratings.service';
import { rosterKeyOf } from './composition/keys';
import type { ReplaceTeamMembersDto } from './dto/teams.dto';
import { TeamsService } from './teams.service';

/**
 * A team Tournament for the members write's composition stories (slice 7a, T6): its Persons, their
 * Clubs and HEMA Ratings ids, a ratings snapshot, and `replace_team_members` played on the seeded
 * rows as 0304 writes them, so the answer read after the save shows what the save stored.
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
} as const;
export type Name = keyof typeof PEOPLE;
export const P = Object.fromEntries(
  Object.entries(PEOPLE).map(([name, person]) => [name, person.id]),
) as Record<Name, string>;
const nameOf = (personId: string) =>
  Object.keys(PEOPLE).find((name) => P[name as Name] === personId) ?? 'Nobody';

const slotOf = (personId: string, position: number | null) => ({
  id: `slot-${personId}`,
  position,
  person_id: personId,
  is_captain: false,
  retired_at: null,
  persons: { given_name: nameOf(personId), family_name: 'Test', global_person_id: null },
});

/** A team: its size, its Slot holders (`seats[i]` holds seat `i + 1`) and its Reserves. */
export interface TeamSeed {
  id: string;
  size: number;
  seats: Name[];
  reserves?: Name[];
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

/** `replace_team_members` as 0304 writes: the roster, then THE WRITE a, b and c. */
function rosterWrite(teams: Row[], ratings: Row[], exceptions: Row[]) {
  return (args: Record<string, unknown>): ChainResult => {
    const team = teams.find((row) => row['id'] === args['p_team_id'])!;
    const members = args['p_members'] as { person_id: string; position: number | null }[];
    team['size'] = args['p_size'];
    team['team_slots'] = members.map((member) => slotOf(member.person_id, member.position));
    const named = new Set(members.map((member) => member.person_id));
    const own = (row: Row) => row['team_id'] === team['id'];
    for (const row of ratings.filter((r) => own(r) && !named.has(String(r['person_id'])))) {
      ratings.splice(ratings.indexOf(row), 1);
    }
    for (const sent of args['p_ratings'] as Row[]) {
      if (!named.has(String(sent['person_id']))) continue;
      const row = ratings.find((r) => own(r) && r['person_id'] === sent['person_id']);
      if (!row)
        ratings.push({ id: `r-new-${String(sent['person_id'])}`, team_id: team['id'], ...sent });
      else if (row['weapon'] !== sent['weapon']) Object.assign(row, sent);
    }
    for (const { kind, status, roster_key, rule_key } of args['p_accepts'] as Row[]) {
      const row = exceptions.find((e) => own(e) && e['kind'] === kind);
      if (row) Object.assign(row, { status, roster_key, rule_key });
      else
        exceptions.push({
          id: `x-${String(kind)}`,
          team_id: team['id'],
          kind,
          status,
          roster_key,
          rule_key,
        });
    }
    return { data: null, error: null };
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
  /** What a write of `audit_log` answers ("Accept as it is", T7); taken by default. */
  audit?: ChainResult;
}

export function setup(world: World) {
  const teams = world.teams.map(teamRow) as Row[];
  const ratings = [...(world.ratings ?? [])];
  const exceptions = [...(world.exceptions ?? [])];
  const persons = Object.entries(PEOPLE).map(([name, person]) => ({
    id: person.id,
    event_id: EV,
    club_id: person.club,
    hema_ratings_id: `h-${name}`,
    global_persons: null,
  }));
  const db = mockSupabase(
    {
      tournaments: {
        rows: [
          {
            id: T,
            event_id: EV,
            weapon: 'longsword',
            team_rules: [],
            ruleset_config: {},
            ...world.tournament,
          },
        ],
      },
      teams: { rows: teams },
      persons: { rows: persons },
      team_member_ratings: { rows: ratings },
      team_rule_exceptions: { rows: exceptions },
      matches: { rows: world.matches ?? [] },
      hema_ratings_snapshots: world.snapshot ?? snapshotOf({}),
      audit_log: world.audit ?? { data: null, error: null },
    },
    { replace_team_members: rosterWrite(teams, ratings, exceptions) },
  );
  const service = { service: db.service } as never;
  return { db, teams: new TeamsService(service, new HemaRatingsService(service)), exceptions };
}

/** A members body: `seats[i]` on seat `i + 1`, then the Reserves; no Captain. */
export function bodyOf(size: number, seats: Name[], reserves: Name[] = []): ReplaceTeamMembersDto {
  return {
    size,
    seats: seats.map((name, index) => ({ position: index + 1, personId: P[name] })),
    reserves: reserves.map((name) => P[name]),
    captainPersonId: null,
  };
}

/** The roster key of a body, as `rosterKeyOf` reads a roster. */
export const rosterKeyOfBody = (body: ReplaceTeamMembersDto) =>
  rosterKeyOf({
    size: body.size,
    members: [...body.seats, ...body.reserves.map((personId) => ({ position: null, personId }))],
  });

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
