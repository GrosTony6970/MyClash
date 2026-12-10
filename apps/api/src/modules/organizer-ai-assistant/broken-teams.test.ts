/**
 * The drafts' team rules line (slice 7a T14, Call 25): a draft that generates a team Tournament's
 * Pools or bracket names the teams whose verdict is `breaks` or `missing`. No flag for a Tournament
 * with no rule, read without a roster (Call 44); null when the rules or the teams could not be read.
 *
 * The story: Marc's Event holds "Team Longsword" (longsword; a total rating of at most 3000, an
 * unrated Fighter counted 1000), "Team Sabre" (a team Tournament with no rule), "Team Dagger"
 * (stored rules that cannot be read, an archive restored raw) and "Longsword" (individual).
 * Another Event holds "Team Rapier", with the same rule and a team that breaks it. Each team has
 * 2 seats.
 * - Lyon: Anna and Ben, 1600 each: 3200, over the cap. Breaks a rule.
 * - Paris: Eve and Fay, 1600 each: over the cap, accepted by Marc. Not named.
 * - Nantes: Chloé on seat 1, seat 2 empty. Not named.
 * - Rennes: Gil 1000 and Hugo, whose rating was not taken. Misses data.
 *
 * The line makes no Tournament read of its own: it is given this Event's Tournament rows, as the
 * drafts' names read them (`readableDraftActions`, whose test proves the Event scope). Team
 * Rapier, of another Event, is never among them.
 *
 * Simulated tables (`{ rows }`): the filters apply, and the double ignores the projection, so each
 * read's select string is asserted.
 */
import { describe, expect, it } from 'vitest';
import type { TeamRule } from '@myclash/types/team-rules';
import {
  filtersFor,
  mockSupabase,
  queriedTables,
  selectsFor,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { rosterKeyOf, ruleKeyOf } from '../teams/composition/keys';
import { draftsBreakingTeamRules } from './broken-teams';

const EVENT = 'e1';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const LONGSWORD = id(1);
const SABRE = id(2);
const DAGGER = id(3);
const SOLO = id(4);
const RAPIER = id(5);

const JUDGE_TOURNAMENT = 'id, weapon, team_rules, ruleset_config';
const TEAM_ROSTER_SELECT =
  'id, tournament_id, name, slug, size, seed, color, logo_url, out_status, team_slots(id, position, person_id, is_captain, retired_at, persons(given_name, family_name, global_person_id, hema_ratings_id, global_persons(hema_ratings_id)))';
const RATING_SELECT = 'id, team_id, person_id, weapon, rating';
const ACCEPTANCE_SELECT = 'id, team_id, kind, status, roster_key, rule_key';
/** A paged read selects once per page: a page of rows, then the empty one that ends it. */
const paged = (select: string) => [select, select];

const CAP: TeamRule = { kind: 'team_rating_total', max: 3000, unratedAs: 1000 };

const tournament = (tid: string, kind: string, teamRules: unknown, eventId = EVENT) => ({
  id: tid,
  event_id: eventId,
  entrant_kind: kind,
  weapon: 'longsword',
  team_rules: teamRules,
  ruleset_config: null,
});

const slot = (person: string, position: number) => ({
  id: `s-${person}`,
  position,
  person_id: person,
  is_captain: false,
  retired_at: null,
  persons: { given_name: person, family_name: 'Test', global_person_id: null },
});
const team = (name: string, tournamentId: string, people: string[]) => ({
  id: name.toLowerCase(),
  tournament_id: tournamentId,
  name,
  slug: name.toLowerCase(),
  size: 2,
  seed: null,
  color: null,
  logo_url: null,
  team_slots: people.map((person, index) => slot(person, index + 1)),
});
const rated = (teamId: string, person: string, rating: number) => ({
  id: `r-${person}`,
  team_id: teamId,
  person_id: person,
  weapon: 'longsword',
  rating,
});
const PARIS_ACCEPTED = {
  id: 'x-paris',
  team_id: 'paris',
  kind: 'team_rating_total',
  status: 'breaks',
  roster_key: rosterKeyOf({
    size: 2,
    members: [
      { position: 1, personId: 'eve' },
      { position: 2, personId: 'fay' },
    ],
  }),
  rule_key: ruleKeyOf(CAP, { count: 2 }),
};

const TOURNAMENTS = [
  tournament(LONGSWORD, 'team', [CAP]),
  tournament(SABRE, 'team', []),
  tournament(DAGGER, 'team', { kind: 'size' }),
  tournament(SOLO, 'individual', []),
  tournament(RAPIER, 'team', [CAP], 'e2'),
];
/** This Event's Tournaments, as the drafts' names read them: the rows the line is given. */
const NAMED_ROWS = TOURNAMENTS.filter((row) => row.event_id === EVENT).map((row) => ({
  id: row.id,
  name: row.id,
  entrant_kind: row.entrant_kind,
  team_rules: row.team_rules,
}));

function seeded(tables: Record<string, TableSeed> = {}) {
  return mockSupabase({
    tournaments: { rows: TOURNAMENTS },
    teams: {
      rows: [
        team('Lyon', LONGSWORD, ['anna', 'ben']),
        team('Paris', LONGSWORD, ['eve', 'fay']),
        team('Nantes', LONGSWORD, ['chloe']),
        team('Rennes', LONGSWORD, ['gil', 'hugo']),
        team('Brest', SABRE, ['ines']),
        team('Lille', RAPIER, ['jade', 'kim']),
      ],
    },
    team_member_ratings: {
      rows: [
        rated('lyon', 'anna', 1600),
        rated('lyon', 'ben', 1600),
        rated('paris', 'eve', 1600),
        rated('paris', 'fay', 1600),
        rated('nantes', 'chloe', 1500),
        rated('rennes', 'gil', 1000),
        rated('lille', 'jade', 2000),
        rated('lille', 'kim', 2000),
      ],
    },
    team_rule_exceptions: { rows: [PARIS_ACCEPTED] },
    ...tables,
  });
}

const draft = (draftId: string, actions: Array<Record<string, unknown>>) => ({
  id: draftId,
  proposed_actions_json: actions,
});
const pools = (tournamentId: string) => ({ kind: 'generate_pools', tournamentId, poolCount: 2 });

const POOLS_DRAFT = draft('d-pools', [pools(LONGSWORD)]);
const BRACKET_DRAFT = draft('d-bracket', [{ kind: 'generate_bracket', tournamentId: LONGSWORD }]);
const NO_RULE_DRAFT = draft('d-sabre', [pools(SABRE)]);
const UNREADABLE_DRAFT = draft('d-dagger', [pools(DAGGER)]);
const SOLO_DRAFT = draft('d-solo', [pools(SOLO)]);
const FOREIGN_DRAFT = draft('d-rapier', [pools(RAPIER)]);
const REFEREE_DRAFT = draft('d-referee', [
  { kind: 'assign_referee', userId: id(9), role: 'referee', poolId: id(8) },
]);
// The model made up a slug for the id: no read carries it, no line.
const MADE_UP_DRAFT = draft('d-made-up', [pools('team-longsword')]);

/** The line for `drafts`, given this Event's Tournament rows as the names read them. */
const flagsOf = (db: ReturnType<typeof seeded>, drafts: Array<ReturnType<typeof draft>>) =>
  draftsBreakingTeamRules(db.service as never, drafts, NAMED_ROWS);

describe('the team rules line of the drafts', () => {
  it('names Lyon (breaks) and Rennes (misses data) on the Pools and bracket drafts, not Paris (accepted)', async () => {
    const db = seeded();

    const flags = await flagsOf(db, [POOLS_DRAFT, BRACKET_DRAFT]);

    expect(flags).toEqual(
      new Map([
        ['d-pools', ['Lyon', 'Rennes']],
        ['d-bracket', ['Lyon', 'Rennes']],
      ]),
    );
    // No Tournament read of its own (the names read them): only the judge's, for Longsword only.
    expect(selectsFor(db.from, 'tournaments')).toEqual([JUDGE_TOURNAMENT]);
    expect(filtersFor(db.from, 'tournaments', 'in')).toEqual([['id', [LONGSWORD]]]);
    expect(selectsFor(db.from, 'teams')).toEqual(paged(TEAM_ROSTER_SELECT));
    expect(filtersFor(db.from, 'teams', 'in')).toEqual([
      ['tournament_id', [LONGSWORD]],
      ['tournament_id', [LONGSWORD]],
    ]);
    expect(selectsFor(db.from, 'team_member_ratings')).toEqual(paged(RATING_SELECT));
    expect(selectsFor(db.from, 'team_rule_exceptions')).toEqual(paged(ACCEPTANCE_SELECT));
  });

  // Ruling 1347, as the readiness row: Marc withdrew Lyon. A generation leaves it out; so does the line.
  it('does not name Lyon, out and breaking a rule; names Rennes still', async () => {
    const db = seeded({
      teams: {
        rows: [
          { ...team('Lyon', LONGSWORD, ['anna', 'ben']), out_status: 'withdrawn' },
          team('Paris', LONGSWORD, ['eve', 'fay']),
          team('Nantes', LONGSWORD, ['chloe']),
          team('Rennes', LONGSWORD, ['gil', 'hugo']),
        ],
      },
    });

    // Base: ['Lyon', 'Rennes'].
    expect(await flagsOf(db, [POOLS_DRAFT])).toEqual(new Map([['d-pools', ['Rennes']]]));
    // No new read: the roster read already holds `out_status`.
    expect(selectsFor(db.from, 'teams')).toEqual(paged(TEAM_ROSTER_SELECT));
  });

  it("gives no line to a referee draft, an individual Tournament's, another Event's, or a made-up id", async () => {
    const db = seeded();

    const flags = await flagsOf(db, [REFEREE_DRAFT, SOLO_DRAFT, FOREIGN_DRAFT, MADE_UP_DRAFT]);

    expect(flags).toEqual(new Map());
    // Team Rapier is not among this Event's rows: no read at all, no roster.
    expect(queriedTables(db.from)).toEqual([]);
  });

  it('reads nothing at all for drafts that generate no Pools and no bracket', async () => {
    const db = seeded();

    expect(await flagsOf(db, [REFEREE_DRAFT])).toEqual(new Map());
    expect(queriedTables(db.from)).toEqual([]);
  });

  // Call 17 (pass 1): a Tournament with no rule looks as today. And a row the drafts do not name
  // (Longsword, with a rule) is not judged.
  // Call 44: no key, never `[]` ("every team meets"), for a Tournament that holds no rule.
  it('gives no flag to a team Tournament with no rule, and reads nothing', async () => {
    const db = seeded();

    expect(await flagsOf(db, [NO_RULE_DRAFT])).toEqual(new Map());
    expect(queriedTables(db.from)).toEqual([]);
  });

  it('a draft of a ruled and a rule-free team Tournament carries the ruled one alone', async () => {
    const db = seeded();

    const both = draft('d-both', [pools(LONGSWORD), pools(SABRE)]);
    expect(await flagsOf(db, [both])).toEqual(new Map([['d-both', ['Lyon', 'Rennes']]]));
  });

  // Call 10: never an all-clear.
  it('answers null for stored rules that cannot be read, and reads no roster', async () => {
    const db = seeded();

    const flags = await flagsOf(db, [UNREADABLE_DRAFT]);

    expect(flags).toEqual(new Map([['d-dagger', null]]));
    expect(queriedTables(db.from)).toEqual([]);
  });

  // Call 25: a failed read gives no draft a false all-clear.
  it.each([
    ['the rosters', 'teams'],
    ['the frozen ratings', 'team_member_ratings'],
  ])(
    'answers null when %s cannot be read; a Tournament with no rule still has no flag',
    async (_what, table) => {
      const db = seeded({ [table]: { data: null, error: { code: '08006', message: 'gone' } } });

      const flags = await flagsOf(db, [POOLS_DRAFT, NO_RULE_DRAFT]);

      expect(flags).toEqual(new Map([['d-pools', null]]));
    },
  );

  // C12 (slice 7b): one of the doors a women finding could take. The draft names the team, and
  // carries no kind and no gender. Lyon: Anna and Ben, two men; Paris: Eve, a woman, and Fay.
  const WOMEN_T = id(6);
  const women = tournament(WOMEN_T, 'team', [{ kind: 'women', min: 1 }]);
  const entry = (pid: string, gender: string) => ({
    id: pid,
    gender_category: gender,
    claimed_by_user_id: null,
    global_persons: null,
  });
  const PEOPLE: TableSeed = {
    rows: [entry('anna', 'man'), entry('ben', 'man'), entry('eve', 'woman'), entry('fay', 'man')],
  };
  const womenFlagsOf = (persons: TableSeed) => {
    const db = seeded({
      tournaments: { rows: [women] },
      teams: {
        rows: [team('Lyon', WOMEN_T, ['anna', 'ben']), team('Paris', WOMEN_T, ['eve', 'fay'])],
      },
      persons,
    });
    const named = [
      { id: WOMEN_T, name: WOMEN_T, entrant_kind: 'team', team_rules: women.team_rules },
    ];
    return draftsBreakingTeamRules(
      db.service as never,
      [draft('d-women', [pools(WOMEN_T)])],
      named,
    );
  };

  it('names Lyon, broken by the women rule (two men), by its name alone; not Paris', async () => {
    expect(await womenFlagsOf(PEOPLE)).toEqual(new Map([['d-women', ['Lyon']]]));
  });

  // Closing review 7b, part 2 m4: read as "nobody known", a failed gender read named both teams
  // for missing data.
  it('answers null when the genders cannot be read', async () => {
    const failed: TableSeed = { data: null, error: { code: '08006', message: 'gone' } };
    expect(await womenFlagsOf(failed)).toEqual(new Map([['d-women', null]]));
  });

  it('answers null for a draft of two team Tournaments when one of them is not checked', async () => {
    const db = seeded();

    const both = draft('d-both', [pools(LONGSWORD), pools(DAGGER)]);
    const flags = await flagsOf(db, [both]);

    expect(flags).toEqual(new Map([['d-both', null]]));
  });
});
