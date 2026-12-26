/**
 * The one reader of the teams' rosters, and the one owner of "rule 8 cannot see this team".
 *
 * The story: Lyon Blades (3 seats) has Anna on seat 2, Ben on seat 1, Chloé as a Reserve and the
 * Captain, and Dan, who left: his row is retired. Paris Sabres has nobody yet.
 * `liveSeatsOf` reads the same story from the members' side: one seat row per member.
 */
import { describe, expect, it } from 'vitest';
import { PageReadFailed } from '../../common/read-every-row-by-id';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import {
  liveSeatsOf,
  teamRostersOf,
  teamWireOf,
  uncheckedTeam,
  uncheckedTeamIdsOf,
  type RosterMember,
  type TeamRoster,
} from './team-roster-read';

const T_A = '55555555-5555-4555-8555-555555555555';
const LYON = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PARIS = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ROSTER_SELECT =
  'id, tournament_id, name, slug, size, seed, color, logo_url, out_status, team_slots(id, position, person_id, ' +
  'is_captain, retired_at, persons(given_name, family_name, global_person_id, hema_ratings_id, global_persons(hema_ratings_id)))';

const person = (
  given: string,
  family: string,
  globalPersonId: string | null,
  rating: { hema_ratings_id?: string | null; global_persons?: { hema_ratings_id: string } } = {},
) => ({
  given_name: given,
  family_name: family,
  global_person_id: globalPersonId,
  ...rating,
});
const slot = (
  personId: string,
  position: number | null,
  persons: ReturnType<typeof person>,
  extra: { is_captain?: boolean; retired_at?: string | null } = {},
) => ({
  id: personId.replace('p-', 'slot-'),
  position,
  person_id: personId,
  is_captain: false,
  retired_at: null,
  persons,
  ...extra,
});

const team = (id: string, name: string, slots: unknown[] = []) => ({
  id,
  tournament_id: T_A,
  name,
  slug: name.toLowerCase().replace(/ /g, '-'),
  size: 3,
  seed: null,
  color: null,
  logo_url: null,
  team_slots: slots,
});

// Anna's HEMA Ratings id is her row's; Chloé's row has none, so it is her profile's.
const lyon = team(LYON, 'Lyon Blades', [
  slot(
    'p-anna',
    2,
    person('Anna', 'Martin', 'g-anna', {
      hema_ratings_id: ' 101 ',
      global_persons: { hema_ratings_id: '999' },
    }),
  ),
  slot('p-dan', 3, person('Dan', 'Roux', 'g-dan'), { retired_at: '2026-11-01T10:00:00Z' }),
  slot(
    'p-chloe',
    null,
    person('Chloé', 'Durand', 'g-chloe', {
      hema_ratings_id: null,
      global_persons: { hema_ratings_id: '303' },
    }),
    { is_captain: true },
  ),
  slot('p-ben', 1, person('Ben', 'Petit', null)),
]);

describe('teamRostersOf', () => {
  it("reads a Tournament's teams with their live members, Slots by number, then the Reserves", async () => {
    const db = mockSupabase({ teams: { rows: [lyon, team(PARIS, 'Paris Sabres')] } });
    const rosters = await teamRostersOf(db.service as never, { tournamentIds: [T_A] });

    expect(rosters.map((roster) => [roster.name, roster.members.map((m) => m.name)])).toEqual([
      ['Lyon Blades', ['Ben Petit', 'Anna Martin', 'Chloé Durand']],
      ['Paris Sabres', []],
    ]);
    expect(rosters[0]!.members).toEqual([
      {
        teamSlotId: 'slot-ben',
        personId: 'p-ben',
        position: 1,
        captain: false,
        name: 'Ben Petit',
        globalPersonId: null,
        hemaRatingsId: null,
      },
      {
        teamSlotId: 'slot-anna',
        personId: 'p-anna',
        position: 2,
        captain: false,
        name: 'Anna Martin',
        globalPersonId: 'g-anna',
        hemaRatingsId: '101',
      },
      {
        teamSlotId: 'slot-chloe',
        personId: 'p-chloe',
        position: null,
        captain: true,
        name: 'Chloé Durand',
        globalPersonId: 'g-chloe',
        hemaRatingsId: '303',
      },
    ]);
    // Paged by id: the first page, then the empty one after the last id.
    expect(selectsFor(db.from, 'teams')).toEqual([ROSTER_SELECT, ROSTER_SELECT]);
    expect(filtersFor(db.from, 'teams', 'in')).toEqual([
      ['tournament_id', [T_A]],
      ['tournament_id', [T_A]],
    ]);
    expect(filtersFor(db.from, 'teams', 'order')).toEqual([['id'], ['id']]);
    expect(filtersFor(db.from, 'teams', 'gt')).toEqual([['id', PARIS]]);
    expect(filtersFor(db.from, 'teams', 'limit')).toEqual([[1000], [1000]]);
  });

  // Slice 8 (ruling 1341, Call 98): the status rides the one roster read, read by its one reader.
  it("reads a team's out status: one of the two words, else in (null)", async () => {
    const db = mockSupabase({
      teams: {
        rows: [
          { ...lyon, out_status: 'disqualified' },
          { ...team(PARIS, 'Paris Sabres'), out_status: 'banana' },
          team('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'Nice'),
        ],
      },
    });
    const rosters = await teamRostersOf(db.service as never, { tournamentIds: [T_A] });
    expect(rosters.map((roster) => [roster.name, roster.outStatus])).toEqual([
      ['Lyon Blades', 'disqualified'],
      ['Paris Sabres', null],
      ['Nice', null],
    ]);
    expect(selectsFor(db.from, 'teams')).toEqual([ROSTER_SELECT, ROSTER_SELECT]);
  });

  it('reads these teams only, by id', async () => {
    const db = mockSupabase({ teams: { rows: [lyon, team(PARIS, 'Paris Sabres')] } });
    const rosters = await teamRostersOf(db.service as never, { teamIds: [PARIS] });
    expect(rosters.map((roster) => roster.teamId)).toEqual([PARIS]);
    expect(filtersFor(db.from, 'teams', 'in')[0]).toEqual(['id', [PARIS]]);
  });

  // PostgREST can answer 1000 rows at most and says nothing: the 1001st team must still be read.
  it('reads every team past the server cut of 1000 rows', async () => {
    const many = Array.from({ length: 1001 }, (_, i) =>
      team(`t-${String(i).padStart(4, '0')}`, `Team ${i}`),
    );
    const db = mockSupabase({ teams: { rows: many, maxRows: 1000 } });
    const rosters = await teamRostersOf(db.service as never, { tournamentIds: [T_A] });
    expect(rosters).toHaveLength(1001);
  });

  it('splits a long id list into pieces of 200', async () => {
    const ids = Array.from({ length: 201 }, (_, i) => `t-${i}`);
    const db = mockSupabase({ teams: { rows: [] } });
    await teamRostersOf(db.service as never, { teamIds: ids });
    expect(
      filtersFor(db.from, 'teams', 'in').map(([, piece]) => (piece as string[]).length),
    ).toEqual([200, 1]);
  });

  it('throws on a refused page, for the caller to answer', async () => {
    const db = mockSupabase({ teams: { data: null, error: { message: 'boom' } as never } });
    await expect(teamRostersOf(db.service as never, { tournamentIds: [T_A] })).rejects.toThrow(
      'boom',
    );
  });
});

describe('uncheckedTeam', () => {
  const member = (position: number | null, globalPersonId: string | null): RosterMember => ({
    teamSlotId: `slot-${position}`,
    personId: `p-${position}`,
    position,
    captain: false,
    name: 'X',
    globalPersonId,
    hemaRatingsId: null,
  });
  const full = [member(1, 'g1'), member(2, 'g2'), member(3, 'g3')];

  it('is false when every seat is named and every member has a Global Person', () => {
    expect(uncheckedTeam({ size: 3, members: full })).toBe(false);
    expect(uncheckedTeam({ size: 3, members: [...full, member(null, 'g4')] })).toBe(false);
  });

  it('is true for a seat with no name', () => {
    expect(uncheckedTeam({ size: 3, members: full.slice(0, 2) })).toBe(true);
  });

  it('is true for a seat holder with no Global Person', () => {
    expect(uncheckedTeam({ size: 3, members: [...full.slice(0, 2), member(3, null)] })).toBe(true);
  });

  it('is true for a Reserve with no Global Person: a Reserve fights the whole team Match', () => {
    expect(uncheckedTeam({ size: 3, members: [...full, member(null, null)] })).toBe(true);
  });

  it('is true for a team with nobody named', () => {
    expect(uncheckedTeam({ size: 3, members: [] })).toBe(true);
  });
});

describe('uncheckedTeamIdsOf', () => {
  const roster = (teamId: string, members: RosterMember[]): TeamRoster => ({
    teamId,
    tournamentId: T_A,
    name: teamId,
    slug: teamId,
    size: 1,
    seed: null,
    color: null,
    logoUrl: null,
    outStatus: null,
    members,
  });
  const linked: RosterMember = {
    teamSlotId: 'slot-anna',
    personId: 'p-anna',
    position: 1,
    captain: false,
    name: 'Anna',
    globalPersonId: 'g-anna',
    hemaRatingsId: null,
  };

  // Paris was deleted after the board read its bouts: the roster read does not return it.
  it('counts a team the roster read did not return as unchecked, never as checked', () => {
    const rosters = [roster(LYON, [linked]), roster('team-oslo', [])];
    expect(uncheckedTeamIdsOf([LYON, PARIS, 'team-oslo'], rosters)).toEqual(
      new Set([PARIS, 'team-oslo']),
    );
  });
});

describe('liveSeatsOf', () => {
  const SEAT_SELECT = 'id, person_id, team_id, tournament_id, position, teams(name, out_status)';
  const seatRow = (id: string, personId: string, position: number | null, retiredAt = null) => ({
    id,
    person_id: personId,
    team_id: LYON,
    tournament_id: T_A,
    position,
    retired_at: retiredAt as string | null,
    teams: { name: 'Lyon Blades', out_status: null },
  });
  const seats = [
    seatRow('s-1', 'p-anna', 2),
    seatRow('s-2', 'p-chloe', null),
    { ...seatRow('s-3', 'p-dan', 3), retired_at: '2026-11-01T10:00:00Z' },
    seatRow('s-4', 'p-ben', 1),
  ];

  // Ruling 1106: a Reserve fights the whole team Match, so her seat counts like Anna's Slot.
  it("reads the live seats of these Persons, Slot holders and Reserves, with the team's name", async () => {
    const db = mockSupabase({ team_slots: { rows: seats } });
    const read = await liveSeatsOf(db.service as never, ['p-anna', 'p-chloe', 'p-dan']);

    expect(read).toEqual([
      {
        personId: 'p-anna',
        teamId: LYON,
        tournamentId: T_A,
        position: 2,
        teamName: 'Lyon Blades',
        teamOut: null,
      },
      {
        personId: 'p-chloe',
        teamId: LYON,
        tournamentId: T_A,
        position: null,
        teamName: 'Lyon Blades',
        teamOut: null,
      },
    ]);
    // Live rows only (ruling 1135: the roster now), paged by id: the first page, then the empty
    // one after the last id.
    expect(selectsFor(db.from, 'team_slots')).toEqual([SEAT_SELECT, SEAT_SELECT]);
    expect(filtersFor(db.from, 'team_slots', 'in')).toEqual([
      ['person_id', ['p-anna', 'p-chloe', 'p-dan']],
      ['person_id', ['p-anna', 'p-chloe', 'p-dan']],
    ]);
    expect(filtersFor(db.from, 'team_slots', 'is')).toEqual([
      ['retired_at', null],
      ['retired_at', null],
    ]);
    expect(filtersFor(db.from, 'team_slots', 'order')).toEqual([['id'], ['id']]);
    expect(filtersFor(db.from, 'team_slots', 'gt')).toEqual([['id', 's-2']]);
    expect(filtersFor(db.from, 'team_slots', 'limit')).toEqual([[1000], [1000]]);
  });

  it('reads nothing for no Person', async () => {
    const db = mockSupabase({ team_slots: { rows: seats } });
    expect(await liveSeatsOf(db.service as never, [])).toEqual([]);
    expect(db.from).not.toHaveBeenCalled();
  });

  it('throws on a refused page, for the caller to answer', async () => {
    const db = mockSupabase({ team_slots: { data: null, error: { message: 'boom' } as never } });
    await expect(liveSeatsOf(db.service as never, ['p-anna'])).rejects.toThrow(PageReadFailed);
  });

  // Slice 8: the seat carries its team's status, read as every reader reads it; the seat stays.
  it("carries an out team's status; a word it does not know reads as in", async () => {
    const out = (id: string, person: string, status: unknown) => ({
      ...seatRow(id, person, 1),
      teams: { name: 'Lyon Blades', out_status: status },
    });
    const db = mockSupabase({
      team_slots: { rows: [out('s-1', 'p-anna', 'withdrawn'), out('s-2', 'p-ben', 'excluded')] },
    });
    const read = await liveSeatsOf(db.service as never, ['p-anna', 'p-ben']);
    expect(read.map((seat) => [seat.personId, seat.teamOut])).toEqual([
      ['p-anna', 'withdrawn'],
      ['p-ben', null],
    ]);
  });
});

describe('teamWireOf', () => {
  it('answers each member checked or not, never their Global Person', async () => {
    const db = mockSupabase({ teams: { rows: [{ ...lyon, out_status: 'withdrawn' }] } });
    const [roster] = await teamRostersOf(db.service as never, { teamIds: [LYON] });
    const wire = teamWireOf(roster!, null);
    expect(wire).toMatchObject({
      id: LYON,
      tournamentId: T_A,
      size: 3,
      unchecked: true,
      outStatus: 'withdrawn',
    });
    expect(wire.members).toEqual([
      { personId: 'p-ben', name: 'Ben Petit', position: 1, captain: false, checked: false },
      { personId: 'p-anna', name: 'Anna Martin', position: 2, captain: false, checked: true },
      { personId: 'p-chloe', name: 'Chloé Durand', position: null, captain: true, checked: true },
    ]);
  });
});
