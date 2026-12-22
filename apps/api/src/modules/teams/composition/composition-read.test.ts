/**
 * The Teams list's judge (slice 7a, T4): what `compositionsOf` reads, and for whom. A Tournament
 * with no rule reads nothing past its own row (Call 17); the Clubs are read only for a Club rule;
 * the size lock only for a team whose `size` rule breaks (Call 36). The double ignores the
 * projection, so each read's select string and its `in` filter are asserted.
 *
 * The story: Tournament A (rapier) holds Lyon AMHE (Anna, Ben, Chloé on the seats, David a
 * Reserve) and Paris Escrime (Eve, Fay, Gil).
 */
import type { TeamRule } from '@myclash/types/team-rules';
import { describe, expect, it } from 'vitest';
import { OwnWordsError } from '../../../common/log-reason';
import { failCall, lostOf } from '../../../common/testing/failing-call';
import { quietFailedCalls, warningsOf } from '../../../common/testing/quiet-failed-calls';
import {
  filtersFor,
  mockSupabase,
  queriedTables,
  selectsFor,
  type TableSeed,
} from '../../../common/testing/supabase-chain';
import type { RosterMember, TeamRoster } from '../team-roster-read';
import { compositionFor, compositionsOf } from './composition-read';
import { GENDER_SELECT } from './gender-facts';
import { rosterKeyOf, ruleKeyOf } from './keys';

const T_A = '55555555-5555-4555-8555-555555555555';
const LYON = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PARIS = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const LYON_AMHE = 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1';
const PARIS_ESCRIME = 'c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c2c2';

const TOURNAMENT_SELECT = 'id, weapon, team_rules, ruleset_config';
const RATING_SELECT = 'id, team_id, person_id, weapon, rating';
const ACCEPTANCE_SELECT = 'id, team_id, kind, status, roster_key, rule_key';
const CLUB_SELECT = 'id, club_id';

const member = (personId: string, position: number | null): RosterMember => ({
  teamSlotId: `slot-${personId}`,
  personId,
  position,
  captain: false,
  name: personId,
  globalPersonId: null,
  hemaRatingsId: null,
});

const roster = (teamId: string, size: number, members: RosterMember[]): TeamRoster => ({
  teamId,
  tournamentId: T_A,
  name: teamId === LYON ? 'Lyon AMHE' : 'Paris Escrime',
  slug: teamId,
  size,
  seed: null,
  color: null,
  logoUrl: null,
  outStatus: null,
  members,
});

const lyon = (size = 3) =>
  roster(LYON, size, [
    member('anna', 1),
    member('ben', 2),
    member('chloe', 3),
    member('david', null),
  ]);
const paris = roster(PARIS, 3, [member('eve', 1), member('fay', 2), member('gil', 3)]);

const tournament = (teamRules: unknown, rulesetConfig: unknown = null) => ({
  rows: [{ id: T_A, weapon: 'rapier', team_rules: teamRules, ruleset_config: rulesetConfig }],
});

const frozen = (person: string, weapon: string, rating: number, team = LYON) => ({
  id: `r-${person}`,
  team_id: team,
  person_id: person,
  weapon,
  rating,
});

function setup(seeds: Record<string, TableSeed>) {
  return mockSupabase({
    team_member_ratings: { rows: [] },
    team_rule_exceptions: { rows: [] },
    persons: { rows: [] },
    matches: { rows: [] },
    ...seeds,
  });
}

const cap = (max: number): TeamRule => ({ kind: 'team_rating_total', max, unratedAs: 1000 });

describe('what the judge reads', () => {
  // An individual Tournament's Teams list has no roster: the judge reads nothing (the anti-goal).
  it('no team: no composition, and nothing read at all', async () => {
    const db = setup({ tournaments: tournament([cap(9000)]) });
    const compositions = await compositionsOf(db.service as never, []);
    expect(compositions.size).toBe(0);
    expect(queriedTables(db.from)).toEqual([]);
  });

  it('no rule: no composition, and nothing read past the Tournament (Call 17)', async () => {
    const db = setup({ tournaments: tournament([]) });
    const compositions = await compositionsOf(db.service as never, [lyon(), paris]);
    expect([...compositions]).toEqual([
      [LYON, null],
      [PARIS, null],
    ]);
    expect(queriedTables(db.from)).toEqual(['tournaments']);
    expect(selectsFor(db.from, 'tournaments')).toEqual([TOURNAMENT_SELECT]);
    expect(filtersFor(db.from, 'tournaments', 'in')).toEqual([['id', [T_A]]]);
  });

  it('a cap rule only: the ratings and the acceptances, no Club', async () => {
    const db = setup({ tournaments: tournament([cap(9000)]) });
    await compositionsOf(db.service as never, [lyon()]);
    expect(queriedTables(db.from)).not.toContain('persons');
    expect(queriedTables(db.from)).toContain('team_member_ratings');
  });

  it('a Club rule: the four reads, their select strings and their filters', async () => {
    const db = setup({ tournaments: tournament([{ kind: 'club_mixed', max: 2 }]) });
    await compositionsOf(db.service as never, [lyon(), paris]);
    expect(selectsFor(db.from, 'tournaments')).toEqual([TOURNAMENT_SELECT]);
    // Each paged read is one select: its first page is empty, and that ends it.
    expect(selectsFor(db.from, 'team_member_ratings')).toEqual([RATING_SELECT]);
    expect(selectsFor(db.from, 'team_rule_exceptions')).toEqual([ACCEPTANCE_SELECT]);
    expect(selectsFor(db.from, 'persons')).toEqual([CLUB_SELECT]);
    expect(filtersFor(db.from, 'team_member_ratings', 'in')).toEqual([['team_id', [LYON, PARIS]]]);
    expect(filtersFor(db.from, 'team_rule_exceptions', 'in')).toEqual([['team_id', [LYON, PARIS]]]);
    expect(filtersFor(db.from, 'persons', 'in')).toEqual([
      ['id', ['anna', 'ben', 'chloe', 'david', 'eve', 'fay', 'gil']],
    ]);
  });

  it('a stored list that cannot be read: missing data, and nothing more read (Call 10)', async () => {
    const db = setup({ tournaments: tournament({}) });
    const compositions = await compositionsOf(db.service as never, [lyon()]);
    expect(compositions.get(LYON)).toEqual({
      verdict: 'missing',
      findings: [],
      rulesUnreadable: true,
    });
    expect(queriedTables(db.from)).toEqual(['tournaments']);
  });

  it('a Tournament deleted after its rosters were read: missing data, said aloud', async () => {
    const said = warningsOf('TeamCompositionRead');
    const db = setup({ tournaments: { rows: [] } });
    const compositions = await compositionsOf(db.service as never, [lyon(), paris]);
    expect(compositions.get(LYON)).toMatchObject({ verdict: 'missing', rulesUnreadable: true });
    expect(said()).toEqual([
      'the team rules of 2 team(s) were not checked: their Tournament was not read',
    ]);
  });

  it('a failed read of the ratings is a fault in our words, never "no composition"', async () => {
    quietFailedCalls();
    const db = setup({ tournaments: tournament([cap(9000)]) });
    const made = failCall(db.from, { table: 'team_member_ratings', verb: 'select' });
    const error = await compositionsOf(db.service as never, [lyon()]).catch((e: unknown) => e);
    expect(made()).toBe(true);
    expect(error).toBeInstanceOf(OwnWordsError);
    expect((error as Error).message).toBe(lostOf('a paged read of team_member_ratings'));
  });
});

describe('the gender is read only for a women rule (slice 7b, Call 55, the anti-goal)', () => {
  const CLUB = { kind: 'club_mixed', max: 2 };
  const WOMEN = { kind: 'women', min: 1 };
  /** The Slot holders: David, Lyon's Reserve, is not read (the judge never reads his gender). */
  const HOLDERS = ['anna', 'ben', 'chloe', 'eve', 'fay', 'gil'];
  const personsRead = async (rules: unknown[]) => {
    const db = setup({ tournaments: tournament(rules) });
    await compositionsOf(db.service as never, [lyon(), paris]);
    return db;
  };

  it('a Club rule only: the Clubs alone, no gender read', async () => {
    const db = await personsRead([CLUB]);
    expect(selectsFor(db.from, 'persons')).toEqual([CLUB_SELECT]);
    // Every table, exactly: a gender read through another table would add one.
    expect(queriedTables(db.from)).toEqual([
      'tournaments',
      'team_member_ratings',
      'team_rule_exceptions',
      'persons',
    ]);
  });

  it('a women rule only: one gender read, every Slot holder by id, no Reserve, no Club read', async () => {
    const db = await personsRead([WOMEN]);
    expect(selectsFor(db.from, 'persons')).toEqual([GENDER_SELECT]);
    expect(filtersFor(db.from, 'persons', 'in')).toEqual([['id', HOLDERS]]);
  });

  it('both: two reads of their own', async () => {
    const db = await personsRead([CLUB, WOMEN]);
    expect(selectsFor(db.from, 'persons')).toEqual([CLUB_SELECT, GENDER_SELECT]);
  });

  it("Lyon's Anna a woman on her entry: the gender reaches the judge, and Lyon meets", async () => {
    const db = setup({
      tournaments: tournament([WOMEN]),
      persons: {
        rows: [
          { id: 'anna', gender_category: 'woman', claimed_by_user_id: null, global_persons: null },
        ],
      },
    });
    const compositions = await compositionsOf(db.service as never, [lyon()]);
    expect(compositions.get(LYON)?.findings[0]).toMatchObject({
      kind: 'women',
      status: 'meets',
      numbers: { count: 1, min: 1 },
    });
  });
});

describe('compositionFor: one team of the answer', () => {
  it('a team the answer holds: its composition, null when its Tournament has no rule', () => {
    expect(compositionFor(new Map([[LYON, null]]), LYON)).toBeNull();
  });

  it('a team the answer does not hold: a fault, never "no rule"', () => {
    expect(() => compositionFor(new Map([[LYON, null]]), PARIS)).toThrow(
      `The team rules' judgement holds no team ${PARIS}`,
    );
  });
});

describe('what the judge is handed', () => {
  it('a frozen rating of longsword, the weapon now rapier: not taken, missing data', async () => {
    const db = setup({
      tournaments: tournament([cap(9000)]),
      team_member_ratings: { rows: [frozen('anna', 'longsword', 1500)] },
    });
    const composition = (await compositionsOf(db.service as never, [lyon()])).get(LYON);
    expect(composition?.verdict).toBe('missing');
    expect(composition?.findings[0]).toMatchObject({ reason: 'rating_not_taken' });
  });

  it('a series of 4 duels: the cap sums 4 members', async () => {
    const series = {
      matchFormat: {
        teamDuels: { pool: { count: 4 }, bracket: { count: 3 }, finals: { count: 3 } },
      },
    };
    const db = setup({
      tournaments: tournament([cap(9000)], series),
      team_member_ratings: {
        rows: ['anna', 'ben', 'chloe', 'david'].map((person) => frozen(person, 'rapier', 1000)),
      },
    });
    const composition = (await compositionsOf(db.service as never, [lyon()])).get(LYON);
    expect(composition?.findings[0]?.numbers).toEqual({ total: 4000, max: 9000, count: 4 });
  });

  it('a damaged format: the cap counts the seats, said once for the whole list, not per team', async () => {
    const said = warningsOf('TeamFacts');
    const db = setup({
      tournaments: tournament([cap(9000)], { matchFormat: { teamDuels: 'x' } }),
    });
    const compositions = await compositionsOf(db.service as never, [lyon(), paris]);
    expect(compositions.get(PARIS)?.findings[0]?.numbers).toMatchObject({ count: 3 });
    expect(said()).toEqual([
      "a Tournament's stored match format does not parse: the team rating cap counts the seats only",
    ]);
  });

  it("Lyon's Reserve David of Paris Escrime: the Clubs reach the judge, and the seats meet", async () => {
    const club = (id: string, clubId: string) => ({ id, club_id: clubId });
    const db = setup({
      tournaments: tournament([{ kind: 'club_same', min: 3 }]),
      persons: {
        rows: [
          club('anna', LYON_AMHE),
          club('ben', LYON_AMHE),
          club('chloe', LYON_AMHE),
          club('david', PARIS_ESCRIME),
        ],
      },
    });
    const composition = (await compositionsOf(db.service as never, [lyon()])).get(LYON);
    expect(composition?.verdict).toBe('meets');
  });
});

describe('the size lock (Call 36): Lyon of size 4 under a size rule of 3 to 3', () => {
  const size: TeamRule = { kind: 'size', min: 3, max: 3 };
  const lyonOf4 = lyon(4);
  const held = {
    id: 'x-size',
    team_id: LYON,
    kind: 'size',
    status: 'breaks',
    roster_key: rosterKeyOf({
      size: 4,
      members: lyonOf4.members.map(({ position, personId }) => ({ position, personId })),
    }),
    rule_key: ruleKeyOf(size, { count: 4 }),
  };
  const bout = (status: string) => ({
    id: `m-${status}`,
    red_team_id: LYON,
    blue_team_id: PARIS,
    status,
  });

  const judged = async (status: string) => {
    const db = setup({
      tournaments: tournament([size]),
      team_rule_exceptions: { rows: [held] },
      matches: { rows: [bout(status)] },
    });
    const compositions = await compositionsOf(db.service as never, [lyonOf4, paris]);
    return { db, lyon: compositions.get(LYON), paris: compositions.get(PARIS) };
  };

  it('a completed bout: the size is locked, the finding acceptable, the acceptance holds', async () => {
    const { db, lyon: composition } = await judged('completed');
    expect(composition?.verdict).toBe('accepted');
    expect(composition?.findings[0]).toMatchObject({ acceptable: true, accepted: true });
    // One read, for Lyon only: Paris meets the rule.
    expect(selectsFor(db.from, 'matches')).toEqual(['id']);
    expect(filtersFor(db.from, 'matches', 'or')[0]).toEqual([
      `red_team_id.eq.${LYON},blue_team_id.eq.${LYON}`,
    ]);
  });

  it('a bout only scheduled: not locked, not acceptable, Lyon breaks the rule', async () => {
    const { lyon: composition, paris: met } = await judged('scheduled');
    expect(composition?.verdict).toBe('breaks');
    expect(composition?.findings[0]).toMatchObject({ acceptable: false, accepted: false });
    expect(met?.verdict).toBe('meets');
  });
});
