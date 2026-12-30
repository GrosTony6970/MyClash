import { afterEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { failCall, lostOf } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  filtersFor,
  mockSupabase,
  queriedTables,
  selectsFor,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import { OrganizationsService } from '../organizations/organizations.service';
import { builtInResolver } from './built-in-resolver.fixtures';
import {
  DUEL_LIST,
  DUEL_ROUNDS,
  DUEL_RULES,
  LYON,
  RUNNING_IN_DUEL_4,
  duelPick,
  duelPicks,
} from './duel-list.fixtures';
import { ScoringService } from './scoring.service';
import { TeamScorersController } from './team-scorers.controller';
import { LINK_TABLES, SLOTS, TEAMS, teamBout } from './team-scorers.fixtures';

/**
 * "Who scored" lists the duels of a series of duels (slice 6 plan, call 23): one entry per closed
 * duel, who fought it for each team (never an id, call 18), its board and how it ended. A bout
 * that is not a series of duels has none, and reads no line-up.
 */

afterEach(() => {
  vi.restoreAllMocks();
});

const ANON = {
  headers: {},
  cookies: {},
  identity: { kind: 'anonymous' },
  staffSession: null,
} as never;

const ID = 'duel bout';
const LILLE = 'team-lille';

/** The bout's phase and its published Event, as the visibility read embeds them. */
const phaseOf = (type: string) => ({
  type,
  tournaments: {
    status: 'running',
    events: { id: 'event-1', status: 'published', organization_id: 'org-a', event_kind: null },
  },
});

/** Lyon–Paris, 4 duels in a Pool, running in duel 4 (`duel-list.fixtures.ts`). */
const duelBout = (over: SupabaseRow = {}) =>
  teamBout({
    id: ID,
    phases: phaseOf('pool'),
    match_rules: DUEL_RULES,
    ...RUNNING_IN_DUEL_4,
    ...over,
  });

function door(bout: SupabaseRow, picks: SupabaseRow[] = duelPicks(ID)) {
  const db = mockSupabase({
    matches: { rows: [bout] },
    exchanges: { rows: [] },
    match_score_corrections: { rows: [] },
    match_penalties: { rows: [] },
    match_lineups: { rows: picks },
    teams: { rows: TEAMS },
    team_slots: { rows: SLOTS },
    ...LINK_TABLES,
  });
  const controller = new TeamScorersController(
    new ScoringService(db as never, builtInResolver(), {} as never),
    { service: db.service } as never,
    new OrganizationsService({ service: db.service } as never),
  );
  return { db, ask: () => controller.teamScorers(ID, ANON) };
}

/** Every key of `value`, at every depth. */
function keysOf(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(keysOf);
  if (value === null || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, inner]) => [key, ...keysOf(inner)]);
}

describe('GET matches/:id/team-scorers on a series of duels', () => {
  it('lists the three closed duels, never the running one', async () => {
    const { ask } = door(duelBout());

    expect((await ask()).duels).toEqual(DUEL_LIST);
  });

  it('reads each side’s seats and the bout’s copy of its rules, whole', async () => {
    const { db, ask } = door(duelBout());

    await ask();

    // A mock ignores the projection: the copy, the phase and the seats are read only if asked for.
    expect(selectsFor(db.from, 'matches')).toContain(
      'red_team_id, blue_team_id, match_number_label, phases(type), red_team:teams!matches_red_team_id_fkey(size), blue_team:teams!matches_blue_team_id_fkey(size), match_rules(ruleset_code, ruleset_version, ruleset_config, scoring_config_json)',
    );
    expect(filtersFor(db.from, 'matches', 'eq')).toContainEqual(['id', ID]);
  });

  it('reads the live line-ups of the bout once, with the names, whole', async () => {
    const { db, ask } = door(duelBout());

    await ask();

    expect(selectsFor(db.from, 'match_lineups')).toEqual([
      'team_id, turn, position, team_slot_id, occurred_at, voided, duel, team_slots(person_id, persons(given_name, family_name))',
    ]);
    expect(filtersFor(db.from, 'match_lineups', 'eq')).toEqual([
      ['match_id', ID],
      ['voided', false],
    ]);
  });

  it('after "Wrong Fighter" in duel 2, duel 2 is the later Fighter’s', async () => {
    const { ask } = door(duelBout(), [...duelPicks(ID), duelPick(ID, LYON, 2, 3, 'Chloé')]);

    expect((await ask()).duels?.[1]?.red).toEqual({
      name: 'Chloé Martin',
      position: 3,
      removed: false,
    });
  });

  it('a duel lost at 3–3 is blue’s, lost by red', async () => {
    const lost = { ...DUEL_ROUNDS[1]!, redScore: 3, blueScore: 3, endReason: 'duel_lost' };
    const { ask } = door(duelBout({ rounds_json: [DUEL_ROUNDS[0], lost, DUEL_ROUNDS[2]] }));

    expect((await ask()).duels?.[1]).toMatchObject({
      redScore: 3,
      blueScore: 3,
      winner: 'blue',
      lost: 'red',
    });
  });

  it('Lille names nobody: duel 2 is its number 2, with no name (ruling 723)', async () => {
    const picks = duelPicks(ID).filter((pick) => pick.team_id === LYON);
    const { ask } = door(duelBout({ blue_team_id: LILLE }), picks);

    expect((await ask()).duels?.[1]?.blue).toEqual({ name: null, position: 2, removed: false });
  });

  describe('Lille (3 seats) in a bracket bout of 4 duels: 2–2, then the extra duel', () => {
    const FIVE = [
      ...DUEL_ROUNDS,
      { round: 4, redScore: 2, blueScore: 5, winnerColor: 'blue', endReason: 'time_limit' },
      { round: 5, redScore: 5, blueScore: 3, winnerColor: 'red', endReason: 'first_to_points' },
    ];
    const lille = (size: number) =>
      duelBout({
        phases: phaseOf('bracket'),
        blue_team_id: LILLE,
        blue_team: { size },
        status: 'completed',
        winner_team_id: LYON,
        current_round: 5,
        rounds_json: FIVE,
      });
    const lyonOnly = duelPicks(ID).filter((pick) => pick.team_id === LYON);
    const blueOf = async (size: number) =>
      (await door(lille(size), lyonOnly).ask()).duels?.map((d) => [d.duel, d.blue, d.extra]);

    it('duels 4 and 5 have no number: seats 4 and 5 would be made up', async () => {
      const none = { name: null, position: null, removed: false };

      expect(await blueOf(3)).toEqual([
        [1, { name: null, position: 1, removed: false }, false],
        [2, { name: null, position: 2, removed: false }, false],
        [3, { name: null, position: 3, removed: false }, false],
        [4, none, false],
        [5, none, true],
      ]);
    });

    it('the seats are the bout read’s `teams.size`: a team of 4 has a number 4', async () => {
      expect((await blueOf(4))?.map(([, blue]) => blue)).toContainEqual({
        name: null,
        position: 4,
        removed: false,
      });
    });
  });

  it('names its Fighters with no id', async () => {
    const answer = await door(duelBout()).ask();

    expect(keysOf(answer.duels)).not.toContain('teamSlotId');
    expect(keysOf(answer.duels)).not.toContain('id');
    expect(JSON.stringify(answer.duels)).not.toMatch(/slot-|person-|team-/);
  });

  it('a failed read of the line-ups is a fault, never "nobody fought"', async () => {
    quietFailedCalls();
    const { db, ask } = door(duelBout());
    failCall(db.from, { table: 'match_lineups', verb: 'select' });

    await expect(ask()).rejects.toEqual(new OwnWordsError(lostOf('the read of match_lineups')));
  });
});

describe('a bout that is not a series of duels', () => {
  it('a relay bout has no duel list, and no line-up is read', async () => {
    const relay = teamBout({ id: ID, phases: phaseOf('pool') });
    const { db, ask } = door(relay, []);

    const answer = await ask();

    expect(answer.duels).toBeNull();
    expect(queriedTables(db.from)).not.toContain('match_lineups');
  });
});
