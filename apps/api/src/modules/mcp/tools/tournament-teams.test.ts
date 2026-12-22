import { beforeEach, describe, expect, it } from 'vitest';
import type { OrgRole } from '@myclash/types';
import {
  LYON_A,
  P,
  teamOwners,
  teamTables,
  type TeamWorld,
} from '../../organizer-ai-assistant/team-drafts.fixtures';
import {
  assertOrgRole,
  caller,
  EVENT,
  forbidden,
  harness,
  id,
  resetWorld,
  TOURNAMENT,
  world,
} from './draft-tools.test-helper';
import { expectNoRawIds } from './no-raw-ids.test-helper';
import { tournamentTeams, type TournamentTeamsArgs } from './tournament-teams';

/**
 * `tournament_teams` (slice S9, ruling 1080.13): the teams as the Teams tab shows them, through its own
 * list over seeded rows. Never a rating of a person, never an id, and a word when the list is cut.
 */
function run(over: Partial<TeamWorld> = {}, args: Partial<TournamentTeamsArgs> = {}) {
  const { tables } = teamTables({ eventId: EVENT, tournamentId: TOURNAMENT, ...over });
  world.tables = tables;
  const h = harness();
  const deps = { ...(h.deps as object), ...teamOwners(h.supabase.service) } as never;
  const asked = { event: 'fal-2026', tournament: 'team-open', ...args };
  return tournamentTeams(asked, caller, deps);
}
type Answer = Extract<Awaited<ReturnType<typeof run>>, { teams: unknown }>;
const teamsOf = async (...given: Parameters<typeof run>) => (await run(...given)) as Answer;
const as = (role: OrgRole) => assertOrgRole.mockResolvedValue(role);

beforeEach(() => {
  resetWorld();
  as('read_only');
});

describe('tournament_teams', () => {
  it('answers each team by name: its seats, its Reserves, its Captain and its empty seats', async () => {
    const answer = await teamsOf({
      lyon: {
        seats: ['marc', 'paul', 'jeanLyon'],
        reserves: ['anna'],
        captain: 'marc',
        over: { seed: 1, color: 'red' },
      },
    });
    expect(answer).toEqual({
      event: 'FAL 2026',
      tournament: 'Team Open',
      total: 2,
      teams: [
        {
          name: 'Lyon A',
          size: 3,
          seed: 1,
          color: 'red',
          members: [
            { name: 'Marc Duval', seat: 1, captain: true },
            { name: 'Paul Petit', seat: 2 },
            // Another person of the Event has that name.
            { name: 'Jean Martin', club: 'Lyon AMHE', seat: 3 },
            { name: 'Anna Costa', seat: null },
          ],
          emptySeats: [],
        },
        {
          name: 'Paris B',
          size: 3,
          seed: null,
          color: null,
          members: [
            { name: 'Léa Roux', seat: 1 },
            { name: 'Tom Berger', seat: 2 },
          ],
          emptySeats: [3],
          // An empty seat is nobody MyClash can check.
          notFullyChecked: true,
        },
      ],
    });
    expectNoRawIds(answer);
  });

  it('says that a team is out, and how', async () => {
    const paris = { seats: ['lea' as const], over: { out_status: 'withdrawn' } };
    const { teams } = await teamsOf({ paris });
    expect(teams.map(({ status }) => status)).toEqual([undefined, 'withdrawn']);
  });

  it('says the rules a team does not meet, who breaks them, and what was accepted', async () => {
    const tournament = {
      team_rules: [
        { kind: 'club_same', min: 3 },
        { kind: 'reserves', max: 0 },
        { kind: 'member_rating', max: 1600, unratedAs: 1700 },
      ],
    };
    const { teams } = await teamsOf({ tournament });
    expect(teams[0]!.rules).toEqual([
      { status: 'breaks', accepted: false, words: '1 Reserves: at most 0.' },
      {
        status: 'missing',
        accepted: false,
        words: 'Marc Duval, Paul Petit, Hugo Blanc: no rating taken. Refresh the ratings.',
      },
    ]);
    expect(teams[1]!.rules).toMatchObject([
      { status: 'incomplete', words: '2 of one Club on the seats: at least 3.' },
      { status: 'missing' },
    ]);
  });

  it('stored rules that cannot be read: it says so, and never that they are met', async () => {
    const answer = await teamsOf({ tournament: { team_rules: 'broken' } });
    expect(answer.rulesUnreadable).toBe(true);
    expect(answer.teams[0]).not.toHaveProperty('rules');
  });

  describe('the women rule', () => {
    const tournament = { team_rules: [{ kind: 'women', min: 1 }] };

    it('reaches an organiser, and names nobody', async () => {
      as('editor');
      const { teams } = await teamsOf({ tournament });
      const words =
        'Women on the seats: 0; at least 1. The gender of somebody on a seat is not known.';
      expect(teams[0]!.rules).toEqual([{ status: 'missing', accepted: false, words }]);
    });

    it('reaches no other member: only that a rule needs attention', async () => {
      const { teams } = await teamsOf({ tournament });
      expect(teams[0]).toMatchObject({ rules: [], anotherRule: true });
      expect(JSON.stringify(teams)).not.toMatch(/women|gender/i);
    });
  });

  it('counts every team and answers a part of them', async () => {
    const more = Array.from({ length: 60 }, (_, n) => ({
      id: id(500 + n),
      tournament_id: TOURNAMENT,
      name: `Team ${String(n).padStart(2, '0')}`,
      slug: `team-${n}`,
      size: 3,
      seed: null,
      color: null,
      logo_url: null,
      out_status: null,
      team_slots: [],
    }));
    const first = await teamsOf({ teams: more });
    expect([first.total, first.teams.length]).toEqual([62, 50]);
    const rest = await teamsOf({ teams: more }, { offset: 50, limit: 10 });
    expect([rest.total, rest.teams.length]).toEqual([62, 10]);
    expect(rest.teams[0]!.name).not.toBe(first.teams[49]!.name);
  });

  it('never says a rating or an id, and hides a name that holds one', async () => {
    const lyon = { seats: ['marc' as const], over: { name: `Lyon ${LYON_A}` } };
    const people = { marc: { family_name: `Duval ${P.marc}`, hema_ratings_id: 'hr-990001' } };
    const answer = await teamsOf({ lyon, people });
    expect(answer.teams.map(({ name }) => name)).toEqual([null, 'Paris B']);
    expect(answer.teams[0]!.members).toEqual([{ name: null, seat: 1 }]);
    expectNoRawIds(answer);
    expect(JSON.stringify(answer)).not.toMatch(/990001|rating/i);
  });

  it('refuses somebody who is no member of the club', async () => {
    assertOrgRole.mockRejectedValue(forbidden());
    expect(await run()).toEqual({
      refusal: "Only the organisation's members can see the teams of Team Open here.",
    });
  });

  it('refuses an individual Tournament, and one the Event does not have', async () => {
    expect(await run({ tournament: { entrant_kind: 'individual' } })).toEqual({
      refusal:
        'Team Open has no teams: Fighters enter it one by one. event_people says who is in it.',
    });
    expect(await run({}, { tournament: 'sabre-open' })).toEqual({
      refusal: 'No Tournament "sabre-open" at FAL 2026 that you can see.',
    });
  });
});
