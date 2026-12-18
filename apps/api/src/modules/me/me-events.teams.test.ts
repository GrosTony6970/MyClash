/**
 * `GET /me/events` for a member of a team (slice 1c-2b, call 11; ruling 1137). A team Tournament
 * has no Registration: her live seat, a Slot or a Reserve's place, is her entry there. Her team
 * Tournament is flagged, she is a competitor, her team's Pool is named and her team's bouts are
 * counted. A Reserve counts every team Match, like a Slot holder (ruling 1106). A seat in a
 * Tournament hidden from her is neither flagged nor counted, and an Event tied to her only by
 * such a seat is left out (the draft bar of ruling 164). The rows build on
 * me-events.drafts.fixtures.ts: Léa, of club org-b, is entered in Events of club org-a.
 */
import 'reflect-metadata';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import {
  baseTables,
  clubMember,
  entry,
  meController,
  scheduleDouble,
  signedIn,
  type Tables,
} from './me-events.drafts.fixtures';
import { readMySeats } from './my-team-seats';

// Its reads are its own, proven by its own test; a duty here is untimed.
vi.mock('../schedule/duty-windows', () => ({
  resolveDutyWindows: vi.fn(
    async (_db: unknown, _logger: unknown, duties: Array<{ id: string }>) =>
      new Map(duties.map((duty) => [duty.id, { startsAt: null, endsAt: null }])),
  ),
}));

const teamTournament = (id: string, eventId: string, name: string, status: string) => ({
  id,
  event_id: eventId,
  slug: id,
  name,
  weapon: 'longsword',
  status,
});
const MELEE = teamTournament('t-team', 'e-pub', 'Team Melee', 'published');
const SECRET = teamTournament('t-team-secret', 'e-pub', 'Team Secret', 'draft');
const WINTER_TEAMS = teamTournament('t-winter-teams', 'e-only', 'Winter Teams', 'draft');

/** One live seat of Léa's: a Slot, or a Reserve's place when `position` is null. */
const seat = (
  id: string,
  personId: string,
  team: { id: string; name: string },
  tournamentId: string,
  position: number | null,
) => ({
  id,
  person_id: personId,
  team_id: team.id,
  tournament_id: tournamentId,
  position,
  retired_at: null,
  teams: { name: team.name },
});
const LYON = { id: 'team-lyon', name: 'Lyon Blades' };
const HIDDEN_TEAM = { id: 'team-secret', name: 'Secret Blades' };
const teamBout = (id: string, red: string, blue: string) => ({
  id,
  red_registration_id: null,
  blue_registration_id: null,
  red_team_id: red,
  blue_team_id: blue,
});

/** The fixtures' rows, with Léa in Slot 2 of Lyon Blades and a seat in the draft Team Secret. */
function withTeams(position: number | null = 2): Tables {
  const tables = baseTables();
  const base = tables['tournaments'] as { rows: Array<Record<string, unknown>> };
  tables['tournaments'] = { rows: [...base.rows, MELEE, SECRET, WINTER_TEAMS] };
  tables['team_slots'] = {
    rows: [
      seat('s-lyon', 'p-pub', LYON, 't-team', position),
      seat('s-secret', 'p-pub', HIDDEN_TEAM, 't-team-secret', 1),
    ],
  };
  const bouts = (tables['matches'] as { rows: Array<Record<string, unknown>> }).rows;
  tables['matches'] = {
    rows: [
      ...bouts,
      teamBout('m-team-1', 'team-lyon', 'team-x'),
      teamBout('m-team-2', 'team-y', 'team-lyon'),
      teamBout('m-team-secret', 'team-secret', 'team-x'),
    ],
  };
  tables['pool_members'] = {
    rows: [
      // Slice 6 part 2: a team's Pool of a round with levels says its level, as a Fighter's does.
      { registration_id: null, team_id: 'team-lyon', pools: { name: 'Pool B', tier: 'upper' } },
      {
        registration_id: 'r-sabre',
        team_id: null,
        pools: { name: 'Pool 7', tier: 'lower', phases: { round: 2 } },
      },
    ],
  };
  return tables;
}

let db: ReturnType<typeof mockSupabase>;
const seed = (tables: Tables) => {
  db = mockSupabase(tables);
};
const myEvents = async () => meController(db, scheduleDouble()).events(signedIn as never);
const eventOf = async (id: string) => (await myEvents()).find((e) => e.event.id === id);

const MELEE_ENTRY = {
  id: 't-team',
  slug: 't-team',
  name: 'Team Melee',
  weapon: 'longsword',
  registered: true,
  registrationId: null,
  poolName: 'Pool B',
  poolTier: 'upper',
  swissRoundsCompleted: null,
  swissRoundCount: null,
  seed: null,
  bibNumber: null,
  team: { id: 'team-lyon', name: 'Lyon Blades', position: 2 },
};

beforeEach(() => seed(withTeams()));

describe("/me/events flags a member's team Tournament, her team's Pool and her team's bouts", () => {
  it('flags the team Tournament with her team and Slot, names its Pool and counts its bouts', async () => {
    const spring = await eventOf('e-pub');

    expect(spring?.tournaments.find((t) => t.id === 't-team')).toEqual(MELEE_ENTRY);
    // Her own entry keeps no team.
    expect(spring?.tournaments.find((t) => t.id === 't-sabre')?.team).toBeNull();
    // S2 part 3, Task 14: her own Pool, round 2's Lower Pool 7, says its level.
    expect(spring?.tournaments.find((t) => t.id === 't-sabre')).toMatchObject({
      poolName: 'Pool 7',
      poolTier: 'lower',
    });
    // Her Sabre bout, and her team's two.
    expect(spring?.counts.matches).toBe(3);
  });

  it('reads her live seats, her teams’ Pools by team and her bouts by her teams', async () => {
    await myEvents();

    expect(selectsFor(db.from, 'team_slots')[0]).toBe(
      'id, person_id, team_id, tournament_id, position, created_at, retired_at, teams(name)',
    );
    expect(selectsFor(db.from, 'pool_members')).toEqual([
      'registration_id, pools ( name, tier, phases ( round ) )',
      'team_id, pools ( name, tier, phases ( round ) )',
    ]);
    expect(filtersFor(db.from, 'pool_members', 'in')).toEqual([
      ['registration_id', ['r-sabre', 'r-long', 'r-autumn', 'r-winter-secret']],
      ['team_id', ['team-lyon', 'team-secret']],
    ]);
    const regs = '(r-sabre,r-long,r-autumn,r-winter-secret)';
    const teams = '(team-lyon,team-secret)';
    // Last: the read of the finished bouts of her teams (`boutsFoughtBy`) goes first.
    expect(filtersFor(db.from, 'matches', 'or').at(-1)).toEqual([
      `red_registration_id.in.${regs},blue_registration_id.in.${regs},red_team_id.in.${teams},blue_team_id.in.${teams}`,
    ]);
  });

  it('makes a member whose only entry at the Event is her seat a competitor there', async () => {
    const tables = withTeams();
    tables['registrations'] = { rows: [] };
    tables['referee_assignments'] = { rows: [] };
    seed(tables);
    const spring = await eventOf('e-pub');

    expect(spring?.roles.isCompetitor).toBe(true);
    expect(spring?.tournaments.filter((t) => t.registered).map((t) => t.id)).toEqual(['t-team']);
    expect(spring?.counts.matches).toBe(2);
  });

  it('flags a Reserve with no Slot, and counts every team Match for her (ruling 1106)', async () => {
    seed(withTeams(null));
    const spring = await eventOf('e-pub');

    expect(spring?.tournaments.find((t) => t.id === 't-team')).toEqual({
      ...MELEE_ENTRY,
      team: { id: 'team-lyon', name: 'Lyon Blades', position: null },
    });
    expect(spring?.counts.matches).toBe(3);
  });
});

describe('/me/events keeps a seat in a draft Tournament hidden (ruling 164)', () => {
  it('neither shows nor counts a seat in a draft Tournament an outsider may not see', async () => {
    const spring = await eventOf('e-pub');

    expect(spring?.tournaments.map((t) => t.id)).toEqual(['t-sabre', 't-team']);
    expect(spring?.counts.matches).toBe(3);
  });

  it("shows a member of the Event's club her draft seat, and counts its bout", async () => {
    const tables = withTeams();
    tables['organization_members'] = clubMember()['organization_members']!;
    seed(tables);
    const spring = await eventOf('e-pub');

    expect(spring?.tournaments.find((t) => t.id === 't-team-secret')?.team).toEqual({
      id: 'team-secret',
      name: 'Secret Blades',
      position: 1,
    });
    // Sabre, the draft Longsword, Lyon's two, and Secret's one.
    expect(spring?.counts.matches).toBe(5);
  });

  it('leaves out an Event tied to her only by a seat in a draft Tournament', async () => {
    const tables = withTeams();
    tables['registrations'] = { rows: [entry('r-sabre', 'p-pub', 't-sabre', 3)] };
    tables['team_slots'] = { rows: [seat('s-winter', 'p-only', LYON, 't-winter-teams', 1)] };
    seed(tables);
    expect((await myEvents()).map((e) => e.event.id)).toEqual(['e-pub']);

    tables['organization_members'] = clubMember()['organization_members']!;
    seed(tables);
    const winter = await eventOf('e-only');
    expect(winter?.tournaments.filter((t) => t.registered).map((t) => t.id)).toEqual([
      't-winter-teams',
    ]);
  });
});

describe('/me/events: her teams’ Pools, and two entries in one Tournament', () => {
  it('reads the Pools of 201 teams in two pieces: one request line holds 200 ids', async () => {
    const teams = Array.from({ length: 201 }, (_, i) => ({ id: `team-${i}`, name: `Team ${i}` }));
    const supabase = mockSupabase({
      team_slots: { rows: teams.map((team, i) => seat(`s-${i}`, 'p-pub', team, `t-${i}`, 1)) },
      matches: { rows: [] },
      pool_members: {
        rows: [
          { team_id: 'team-0', pools: { name: 'Pool A' } },
          { team_id: 'team-200', pools: { name: 'Pool Z' } },
        ],
      },
    });

    const seats = await readMySeats(supabase.service as never, ['p-pub']);

    const pieces = filtersFor(supabase.from, 'pool_members', 'in') as Array<[string, string[]]>;
    expect(pieces.map(([column, ids]) => [column, ids.length])).toEqual([
      ['team_id', 200],
      ['team_id', 1],
    ]);
    expect(selectsFor(supabase.from, 'pool_members')).toEqual([
      'team_id, pools ( name, tier, phases ( round ) )',
      'team_id, pools ( name, tier, phases ( round ) )',
    ]);
    expect(seats.find((s) => s.teamId === 'team-200')?.poolName).toBe('Pool Z');
  });

  // The database refuses this (0281); were it to happen, the list fails rather than pick one.
  it("names her team's Pool of the last pool round it sits in (ruling 1427)", async () => {
    const team = { id: 'team-lyon', name: 'Lyon Blades' };
    const supabase = mockSupabase({
      team_slots: { rows: [seat('s-1', 'p-pub', team, 't-team', 1)] },
      matches: { rows: [] },
      // Round 2's seat first: a read that keeps the last row would name round 1's Pool.
      pool_members: {
        rows: [
          { team_id: 'team-lyon', pools: { name: 'Pool C', tier: 'lower', phases: { round: 2 } } },
          { team_id: 'team-lyon', pools: { name: 'Pool A', tier: null, phases: { round: 1 } } },
        ],
      },
    });

    const seats = await readMySeats(supabase.service as never, ['p-pub']);

    expect(seats.find((s) => s.teamId === 'team-lyon')).toMatchObject({
      poolName: 'Pool C',
      poolTier: 'lower',
    });
    expect(selectsFor(supabase.from, 'pool_members')).toEqual([
      'team_id, pools ( name, tier, phases ( round ) )',
    ]);
  });

  it('fails the list when a Registration and a seat of hers share one Tournament', async () => {
    const tables = withTeams();
    const slots = (tables['team_slots'] as { rows: Array<Record<string, unknown>> }).rows;
    tables['team_slots'] = { rows: [...slots, seat('s-sabre', 'p-pub', LYON, 't-sabre', 3)] };
    seed(tables);

    await expect(myEvents()).rejects.toThrow('a side is either a Registration or a Team');
  });
});

describe('/me/events fails when a team read fails (ruling 461)', () => {
  it('fails the list when her seats are not read', async () => {
    seed({ ...withTeams(), team_slots: { data: null, error: { message: 'boom' } } });

    await expect(myEvents()).rejects.toThrow('My events: team seats and bouts not read: boom');
  });

  it("fails the list when her team's Pool is not read", async () => {
    seed({
      ...withTeams(),
      registrations: { rows: [] },
      pool_members: { data: null, error: { message: 'boom' } },
    });

    await expect(myEvents()).rejects.toThrow('My events: Pools not read: boom');
  });
});
