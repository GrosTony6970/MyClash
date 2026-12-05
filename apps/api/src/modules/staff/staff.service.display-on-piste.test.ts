import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { captureApiException } from '../../common/observability/sentry';
import { failCall, lostOf } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  filtersFor,
  queriedTables,
  selectsFor,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import { ANON, displayRow, serviceOn } from './staff.service.display.fixtures';

vi.mock('../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));

/**
 * The TV says who is on the piste for each team of a Match (the 2a plan, call 16), from its line-up
 * rows. Lyon is red (Anna, Chloé), Paris is blue (Marc). A fault there never costs the score.
 */

const LYON = 'team-lyon';
const PARIS = 'team-paris';
const team = (id: string, name: string) => ({ id, name, color: null, logo_url: null });

const teamBout = (over: SupabaseRow = {}): SupabaseRow =>
  displayRow('m1', {
    red_registration_id: null,
    blue_registration_id: null,
    red_team_id: LYON,
    blue_team_id: PARIS,
    red: null,
    blue: null,
    red_team: team(LYON, 'Lyon Blades'),
    blue_team: team(PARIS, 'Paris Edge'),
    red_score: 4,
    blue_score: 2,
    ...over,
  });

const slotOf = (given: string) => ({
  person_id: `p-${given}`,
  persons: { given_name: given, family_name: 'X' },
});

/** Lyon's "Who starts?": Anna at number 1. */
const lineup = (over: SupabaseRow = {}): SupabaseRow => ({
  match_id: 'm1',
  team_id: LYON,
  turn: 1,
  position: 1,
  team_slot_id: 'slot-anna',
  occurred_at: '2026-12-01T10:00:00+00:00',
  voided: false,
  team_slots: slotOf('Anna'),
  ...over,
});

const ANNA_ON = { position: 1, teamSlotId: 'slot-anna', name: 'Anna X', removed: false };

const reported = () => vi.mocked(captureApiException).mock.calls;

beforeEach(() => {
  vi.restoreAllMocks();
  vi.mocked(captureApiException).mockClear();
});

async function shown(lineups: readonly SupabaseRow[], bout = teamBout()) {
  const { service, from } = serviceOn([bout], undefined, lineups);
  const payload = await service.getPublicMatchDisplay('m1', ANON);
  return { payload, from, on: [payload.redOnPiste, payload.blueOnPiste] };
}

describe('StaffService.getPublicMatchDisplay: who is on the piste', () => {
  it('reads the live line-ups of the bout, with the names', async () => {
    const { from } = await shown([lineup()]);

    expect(selectsFor(from, 'match_lineups')).toEqual([
      'team_id, turn, position, team_slot_id, occurred_at, voided, duel, team_slots(person_id, persons(given_name, family_name))',
    ]);
    expect(filtersFor(from, 'match_lineups', 'eq')).toEqual([
      ['match_id', 'm1'],
      ['voided', false],
    ]);
  });

  // Slice 6, Call 15: the pair of duel N is the rows of duel N. A relay row says none.
  it("sends each row's duel, and null for a row of none", async () => {
    const { payload } = await shown([
      lineup({ duel: 2 }),
      lineup({ team_id: PARIS, team_slot_id: 'slot-marc', duel: null }),
    ]);

    expect(payload.lineups).toEqual([
      expect.objectContaining({ teamId: LYON, duel: 2 }),
      expect.objectContaining({ teamId: PARIS, duel: null }),
    ]);
  });

  it('names Anna and her number; a team with no line-up yet is null', async () => {
    expect((await shown([lineup()])).on).toEqual([ANNA_ON, null]);
  });

  it('names the last change of each team', async () => {
    const { on } = await shown([
      lineup({ turn: 2, position: 2, team_slot_id: 'slot-chloe', team_slots: slotOf('Chloé') }),
      lineup(),
      lineup({
        team_id: PARIS,
        position: 3,
        team_slot_id: 'slot-marc',
        team_slots: slotOf('Marc'),
      }),
    ]);

    expect(on).toEqual([
      { position: 2, teamSlotId: 'slot-chloe', name: 'Chloé X', removed: false },
      { position: 3, teamSlotId: 'slot-marc', name: 'Marc X', removed: false },
    ]);
  });

  it('says a removed member by her number, with no name', async () => {
    const { on } = await shown([lineup({ team_slots: { person_id: null, persons: null } })]);

    expect(on[0]).toEqual({ position: 1, teamSlotId: 'slot-anna', name: null, removed: true });
  });

  it('says a number with nobody named by its number: nobody was removed', async () => {
    const { on } = await shown([lineup({ team_slot_id: null, team_slots: null })]);

    expect(on[0]).toEqual({ position: 1, teamSlotId: null, name: null, removed: false });
  });

  it('is null on both sides when nobody is on', async () => {
    expect((await shown([])).on).toEqual([null, null]);
  });

  it('keeps a team whose opponent is not known yet', async () => {
    const waiting = teamBout({ blue_team_id: null, blue_team: null });

    expect((await shown([lineup()], waiting)).on).toEqual([ANNA_ON, null]);
  });

  it('is null on both sides of a bout of Fighters, and no line-up is read', async () => {
    const { on, from } = await shown([lineup()], displayRow('m1'));

    expect(on).toEqual([null, null]);
    expect(queriedTables(from)).not.toContain('match_lineups');
  });

  it('a read that fails is unknown, not "nobody yet"; it is reported, and the TV keeps the score', async () => {
    quietFailedCalls();
    const { service, from } = serviceOn([teamBout()], undefined, [lineup()]);
    const failed = failCall(from, { table: 'match_lineups', verb: 'select' });

    const payload = await service.getPublicMatchDisplay('m1', ANON);

    expect(failed()).toBe(true);
    expect(payload).toMatchObject({
      redOnPiste: 'unknown',
      blueOnPiste: 'unknown',
      redFighterName: 'Lyon Blades',
      redScore: 4,
      blueScore: 2,
    });
    expect(reported()).toEqual([
      [new OwnWordsError(lostOf('the read of match_lineups')), { door: 'staff/display' }],
    ]);
  });

  it('a read that fails leaves the empty side null: no team is there to be unknown', async () => {
    quietFailedCalls();
    const waiting = teamBout({ blue_team_id: null, blue_team: null });
    const { service, from } = serviceOn([waiting], undefined, [lineup()]);
    failCall(from, { table: 'match_lineups', verb: 'select' });

    const payload = await service.getPublicMatchDisplay('m1', ANON);

    expect([payload.redOnPiste, payload.blueOnPiste]).toEqual(['unknown', null]);
  });

  it('reports nothing when the read answers', async () => {
    await shown([lineup()]);

    expect(reported()).toEqual([]);
  });
});
