import { beforeEach, describe, expect, it, vi } from 'vitest';
import { captureApiException } from '../../common/observability/sentry';
import { failCall } from '../../common/testing/failing-call';
import { quietFailedCalls, warningsOf } from '../../common/testing/quiet-failed-calls';
import {
  filtersFor,
  queriedTables,
  selectsFor,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import { ANON, displayRow, serviceOn } from './staff.service.display.fixtures';

vi.mock('../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));

/**
 * The TV says who is next and since when each Fighter is on (slice 4 plan, call 27), so its payload
 * carries each team side as the bout's summary does and the bout's live line-up rows. Lyon (red,
 * Anna and Chloé) meets Paris (blue, Marc) in a bout of Tournament t-1. A bout of Fighters reads no
 * roster. A fault in either read never costs the score.
 */

const LYON = 'team-lyon';
const PARIS = 'team-paris';
const embed = (id: string, name: string) => ({ id, name, color: null, logo_url: null });

const teamBout = (over: SupabaseRow = {}): SupabaseRow =>
  displayRow('m1', {
    red_registration_id: null,
    blue_registration_id: null,
    red_team_id: LYON,
    blue_team_id: PARIS,
    red: null,
    blue: null,
    red_team: embed(LYON, 'Lyon Blades'),
    blue_team: embed(PARIS, 'Paris Edge'),
    red_score: 4,
    blue_score: 2,
    ...over,
  });

const member = (id: string, position: number | null, given: string) => ({
  id,
  position,
  person_id: `p-${id}`,
  is_captain: false,
  retired_at: null,
  persons: {
    given_name: given,
    family_name: 'X',
    global_person_id: null,
    hema_ratings_id: null,
    global_persons: null,
  },
});

const roster = (id: string, slots: object[], tournament_id = 't-1'): SupabaseRow => ({
  id,
  tournament_id,
  name: id,
  slug: id,
  size: 3,
  seed: null,
  color: null,
  logo_url: null,
  team_slots: slots,
});

const ROSTERS = [
  roster(LYON, [member('slot-chloe', 2, 'Chloé'), member('slot-anna', 1, 'Anna')]),
  roster(PARIS, [member('slot-marc', 1, 'Marc')]),
];

const LYON_WIRE = {
  size: 3,
  members: [
    { teamSlotId: 'slot-anna', position: 1, name: 'Anna X' },
    { teamSlotId: 'slot-chloe', position: 2, name: 'Chloé X' },
  ],
};
const PARIS_WIRE = { size: 3, members: [{ teamSlotId: 'slot-marc', position: 1, name: 'Marc X' }] };

/** Lyon's "Who starts?": Anna at number 1. */
const LINEUP: SupabaseRow = {
  match_id: 'm1',
  team_id: LYON,
  turn: 1,
  position: 1,
  team_slot_id: 'slot-anna',
  occurred_at: '2026-12-01T10:00:00+00:00',
  voided: false,
  team_slots: { person_id: 'p-slot-anna', persons: { given_name: 'Anna', family_name: 'X' } },
};

/** The row as the TV gets it: the shape `onPisteOf` and `proposedFresh` read. */
const LINEUP_WIRE = {
  teamId: LYON,
  turn: 1,
  position: 1,
  teamSlotId: 'slot-anna',
  name: 'Anna X',
  removed: false,
  occurredAt: '2026-12-01T10:00:00+00:00',
  voided: false,
};

const ANNA_ON = { position: 1, teamSlotId: 'slot-anna', name: 'Anna X', removed: false };

const ROSTER_SELECT =
  'id, tournament_id, name, slug, size, seed, color, logo_url, out_status, team_slots(id, position, person_id, is_captain, retired_at, persons(given_name, family_name, global_person_id, hema_ratings_id, global_persons(hema_ratings_id)))';

beforeEach(() => {
  vi.restoreAllMocks();
  vi.mocked(captureApiException).mockClear();
});

async function shown(bout: SupabaseRow, rosters = ROSTERS) {
  const { service, from } = serviceOn([bout], undefined, [LINEUP], rosters);
  return { payload: await service.getPublicMatchDisplay('m1', ANON), from };
}

describe('StaffService.getPublicMatchDisplay: the teams and the line-up rows', () => {
  it("gives a team bout both teams' sizes and members, and its live line-up rows", async () => {
    const { payload } = await shown(teamBout());

    expect(payload).toMatchObject({
      redTeam: LYON_WIRE,
      blueTeam: PARIS_WIRE,
      lineups: [LINEUP_WIRE],
      redOnPiste: ANNA_ON,
      blueOnPiste: null,
    });
  });

  it('reads the rosters of the two teams once, by id, and the live line-ups, each select pinned', async () => {
    const { from } = await shown(teamBout());

    // One page of rows, and the empty page that ends it.
    expect(selectsFor(from, 'teams')).toEqual([ROSTER_SELECT, ROSTER_SELECT]);
    const [column, ids] = filtersFor(from, 'teams', 'in')[0] as [string, string[]];
    expect([column, [...ids].sort()]).toEqual(['id', [LYON, PARIS]]);
    expect(selectsFor(from, 'match_lineups')).toEqual([
      'team_id, turn, position, team_slot_id, occurred_at, voided, duel, team_slots(person_id, persons(given_name, family_name))',
    ]);
    expect(filtersFor(from, 'match_lineups', 'eq')).toEqual([
      ['match_id', 'm1'],
      ['voided', false],
    ]);
  });

  it('gives a bout of Fighters null teams and no rows, and reads no roster and no line-up', async () => {
    const { payload, from } = await shown(displayRow('m1'));

    expect(payload).toMatchObject({ redTeam: null, blueTeam: null, lineups: null });
    expect(queriedTables(from)).not.toContain('teams');
    expect(queriedTables(from)).not.toContain('match_lineups');
  });

  it('reads only the team that is known: the side still waiting is null', async () => {
    const { payload, from } = await shown(teamBout({ blue_team_id: null, blue_team: null }));

    expect(payload).toMatchObject({ redTeam: LYON_WIRE, blueTeam: null });
    expect(filtersFor(from, 'teams', 'in')[0]).toEqual(['id', [LYON]]);
  });

  it("names no member of a team of another Tournament, and logs it: the bout's Tournament is the one asked", async () => {
    const lines = warningsOf('SummaryTeams');
    const elsewhere = [ROSTERS[0]!, roster(PARIS, [member('slot-marc', 1, 'Marc')], 't-2')];

    const { payload } = await shown(teamBout(), elsewhere);

    expect(payload).toMatchObject({ redTeam: LYON_WIRE, blueTeam: null });
    expect(lines()).toEqual([
      'the roster of team team-paris on bout m1 is of another Tournament, so its members are not sent',
    ]);
  });

  it('a failed roster read makes each team unknown and logs it; the score, the rows and who is on stay', async () => {
    const lines = warningsOf('SummaryTeams');
    const { service, from } = serviceOn([teamBout()], undefined, [LINEUP], ROSTERS);
    const failed = failCall(from, { table: 'teams', verb: 'select' });

    const payload = await service.getPublicMatchDisplay('m1', ANON);

    expect(failed()).toBe(true);
    expect(payload).toMatchObject({
      redTeam: 'unknown',
      blueTeam: 'unknown',
      lineups: [LINEUP_WIRE],
      redOnPiste: ANNA_ON,
      redFighterName: 'Lyon Blades',
      redScore: 4,
      blueScore: 2,
    });
    // Our words and the code: a database's text can hold a value.
    expect(lines()).toEqual([
      'the rosters of the teams team-lyon, team-paris were not read: connection_failure (08006)',
    ]);
  });

  it('a failed line-up read makes the rows unknown, never "no rows"; the teams and the score stay', async () => {
    quietFailedCalls();
    const { service, from } = serviceOn([teamBout()], undefined, [LINEUP], ROSTERS);
    failCall(from, { table: 'match_lineups', verb: 'select' });

    const payload = await service.getPublicMatchDisplay('m1', ANON);

    expect(payload).toMatchObject({
      lineups: 'unknown',
      redOnPiste: 'unknown',
      redTeam: LYON_WIRE,
      blueTeam: PARIS_WIRE,
      redScore: 4,
    });
    // Answered 'unknown' and still reported, once.
    expect(captureApiException).toHaveBeenCalledTimes(1);
  });

  it('sends no member of a bout that came without its Tournament, and logs it in its own words', async () => {
    const lines = warningsOf('OnPisteRead');
    const phases = { tournaments: { name: 'Longsword Open', status: 'running' } };

    const { payload, from } = await shown(teamBout({ phases }));

    expect(payload).toMatchObject({ redTeam: null, blueTeam: null, lineups: [LINEUP_WIRE] });
    expect(queriedTables(from)).not.toContain('teams');
    expect(lines()).toEqual([
      'bout m1 came without its Tournament, so the members of its teams are not sent',
    ]);
  });
});
