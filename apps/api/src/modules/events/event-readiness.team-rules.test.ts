/**
 * The readiness row "Team rules" (slice 7a T12, Call 24): one per team Tournament that holds a
 * rule, `warn` when a team breaks a rule or misses data, `ok` otherwise, omitted when the
 * Tournament holds no rule. Its values are two counts (C12).
 *
 * The story: Marc's Event holds "Team Longsword" (longsword; on the seats at least 2 of one Club,
 * and a total rating of at most 3000, unrated counted 1000), "Team Sabre" (a team Tournament with
 * no rule) and "Longsword" (individual). Each team has 2 seats.
 * - Lyon: Anna and Ben of Lyon AMHE, 1600 each: 3200, over the cap. Breaks a rule.
 * - Nantes: Chloé of Nantes Escrime on seat 1, seat 2 empty, 1500. Not complete.
 * - Paris: Eve and Fay of Paris Escrime, 1600 each: 3200, over the cap, accepted by Marc.
 * - Sabre: Gil, in Team Sabre.
 *
 * Simulated tables (`{ rows }`): the filters apply, and the double ignores the projection, so each
 * read's select string is asserted.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TeamRule } from '@myclash/types/team-rules';
import { EventsService } from './events.service';
import {
  computeEventReadiness,
  type ReadinessTournamentSnapshot,
  type ReadinessRows,
} from './event-readiness';
import { buildReadinessSnapshot } from './event-readiness-snapshot';
import { readyTournament } from './event-readiness.fixtures';
import { teamRulesCheck } from './event-readiness-team-rules';
import { createRulesetRegistry } from '../rulesets/ruleset-registry';
import { rosterKeyOf, ruleKeyOf } from '../teams/composition/keys';
import {
  filtersFor,
  mockSupabase,
  queriedTables,
  selectsFor,
  type TableSeed,
} from '../../common/testing/supabase-chain';

const assertOrgRole = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  assertOrgRole.mockResolvedValue(undefined);
});

const T = 't-team';
const SABRE = 't-sabre';
const EVENT_TOURNAMENTS =
  'id, slug, name, status, color, ruleset_code, max_participants, max_waitlist, entrant_kind, team_rules, format_json';
const JUDGE_TOURNAMENT = 'id, weapon, team_rules, ruleset_config';
const TEAM_ROSTER_SELECT =
  'id, tournament_id, name, slug, size, seed, color, logo_url, out_status, team_slots(id, position, person_id, is_captain, retired_at, persons(given_name, family_name, global_person_id, hema_ratings_id, global_persons(hema_ratings_id)))';
const ROSTER_QUALITY =
  'id, club_id, hema_ratings_id, global_person_id, global_persons(hema_ratings_id)';
const RATING_SELECT = 'id, team_id, person_id, weapon, rating';
const ACCEPTANCE_SELECT = 'id, team_id, kind, status, roster_key, rule_key';

const CAP: TeamRule = { kind: 'team_rating_total', max: 3000, unratedAs: 1000 };
const RULES: TeamRule[] = [{ kind: 'club_same', min: 2 }, CAP];

const tournament = (id: string, kind: string, teamRules: unknown, sort: number) => ({
  id,
  event_id: 'e1',
  slug: id,
  name: id,
  status: 'draft',
  color: null,
  ruleset_code: 'TF_v1',
  max_participants: null,
  max_waitlist: null,
  entrant_kind: kind,
  sort_order: sort,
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
  persons: {
    given_name: person,
    family_name: 'Test',
    global_person_id: null,
    hema_ratings_id: null,
    global_persons: null,
  },
});
const team = (id: string, tournamentId: string, people: string[]) => ({
  id,
  tournament_id: tournamentId,
  name: id,
  slug: id,
  size: 2,
  seed: null,
  color: null,
  logo_url: null,
  team_slots: people.map((person, index) => slot(person, index + 1)),
});
const person = (id: string, club: string) => ({
  id,
  event_id: 'e1',
  club_id: club,
  hema_ratings_id: null,
  global_person_id: null,
  global_persons: null,
});
const rated = (teamId: string, person: string, rating: number) => ({
  id: `r-${person}`,
  team_id: teamId,
  person_id: person,
  weapon: 'longsword',
  rating,
});
/** Marc accepted Paris's cap, as `status` (Call 34: the status is part of the acceptance). */
const parisAccepted = (status: string) => ({
  id: 'x-paris',
  team_id: 'paris',
  kind: 'team_rating_total',
  status,
  roster_key: rosterKeyOf({
    size: 2,
    members: [
      { position: 1, personId: 'eve' },
      { position: 2, personId: 'fay' },
    ],
  }),
  rule_key: ruleKeyOf(CAP, { count: 2 }),
});

const RATINGS = [
  rated('lyon', 'anna', 1600),
  rated('lyon', 'ben', 1600),
  rated('nantes', 'chloe', 1500),
  rated('paris', 'eve', 1600),
  rated('paris', 'fay', 1600),
];

function seeded(tables: Record<string, TableSeed> = {}) {
  const db = mockSupabase({
    events: { rows: [{ id: 'e1', organization_id: 'org-1', status: 'draft' }] },
    tournaments: {
      rows: [
        tournament('t-ind', 'individual', [], 1),
        tournament(T, 'team', RULES, 2),
        tournament(SABRE, 'team', [], 3),
      ],
    },
    registrations: { rows: [] },
    teams: {
      rows: [
        team('lyon', T, ['anna', 'ben']),
        team('nantes', T, ['chloe']),
        team('paris', T, ['eve', 'fay']),
        team('sabre', SABRE, ['gil']),
      ],
    },
    persons: {
      rows: [
        person('anna', 'lyon-amhe'),
        person('ben', 'lyon-amhe'),
        person('chloe', 'nantes-escrime'),
        person('eve', 'paris-escrime'),
        person('fay', 'paris-escrime'),
        person('gil', 'lyon-amhe'),
      ],
    },
    team_member_ratings: { rows: RATINGS },
    team_rule_exceptions: { rows: [parisAccepted('breaks')] },
    matches: { rows: [] },
    phases: { rows: [] },
    lices: { rows: [] },
    event_staff_lice_assignments: { rows: [] },
    ...tables,
  });
  const service = new EventsService(
    db as never,
    { assertOrgRole } as never,
    {} as never,
    createRulesetRegistry(),
    undefined,
    {} as never,
  );
  return { db, service };
}

async function teamRulesRows(tables: Record<string, TableSeed> = {}) {
  const { db, service } = seeded(tables);
  const { checks } = await service.getEventReadiness('e1', 'u1');
  return { db, rows: checks.filter((check) => check.key === 'teamRules') };
}

describe('the readiness row "Team rules" of an Event', () => {
  it('Lyon breaks, Nantes is not complete, Paris is accepted: warn, 1 broken, 0 missing', async () => {
    const { db, rows } = await teamRulesRows();
    // Team Sabre holds no rule: no row of its own.
    expect(rows).toEqual([
      { key: 'teamRules', level: 'warn', values: { broken: 1, missing: 0 }, tournamentId: T },
    ]);
    // The rules ride on the Event's Tournaments read; the judge reads the ruled Tournament once.
    expect(selectsFor(db.from, 'tournaments')).toEqual([EVENT_TOURNAMENTS, JUDGE_TOURNAMENT]);
    // The rosters of the Tournament holding a rule only.
    expect(filtersFor(db.from, 'tournaments', 'in')).toEqual([['id', [T]]]);
    // A paged read selects once per page: a page of rows, then the empty one that ends it.
    const paged = (select: string) => [select, select];
    expect(selectsFor(db.from, 'teams')).toEqual(['tournament_id', ...paged(TEAM_ROSTER_SELECT)]);
    expect(filtersFor(db.from, 'teams', 'in')).toEqual([
      ['tournament_id', [T, SABRE]],
      ['tournament_id', [T]],
      ['tournament_id', [T]],
    ]);
    expect(selectsFor(db.from, 'team_member_ratings')).toEqual(paged(RATING_SELECT));
    expect(selectsFor(db.from, 'team_rule_exceptions')).toEqual(paged(ACCEPTANCE_SELECT));
    expect(selectsFor(db.from, 'persons')).toEqual([ROSTER_QUALITY, ...paged('id, club_id')]);
  });

  // Call 34: Marc accepted Paris's cap while Fay had no rating taken. Fay now has 1600: the cap
  // breaks, and the acceptance of "missing data" holds no more.
  it('an acceptance of missing data whose finding now breaks: Paris counted broken', async () => {
    const { rows } = await teamRulesRows({
      team_rule_exceptions: { rows: [parisAccepted('missing')] },
    });
    expect(rows).toEqual([
      { key: 'teamRules', level: 'warn', values: { broken: 2, missing: 0 }, tournamentId: T },
    ]);
  });

  it('Ben with no rating taken: Lyon misses data, counted missing', async () => {
    const { rows } = await teamRulesRows({
      team_member_ratings: { rows: RATINGS.filter((row) => row.person_id !== 'ben') },
    });
    expect(rows[0]?.values).toEqual({ broken: 0, missing: 1 });
  });

  it('every team meets, open or accepted: ok', async () => {
    const { rows } = await teamRulesRows({
      team_member_ratings: { rows: RATINGS.filter((row) => row.team_id !== 'lyon') },
      teams: { rows: [team('nantes', T, ['chloe']), team('paris', T, ['eve', 'fay'])] },
    });
    expect(rows).toEqual([
      { key: 'teamRules', level: 'ok', values: { broken: 0, missing: 0 }, tournamentId: T },
    ]);
  });

  // Ruling 1347: Marc withdrew Lyon. It still breaks the cap, but an out team is not counted.
  it('Lyon withdrawn and breaking a rule: not counted, ok', async () => {
    const lyonOut = { ...team('lyon', T, ['anna', 'ben']), out_status: 'withdrawn' };
    const others = [team('nantes', T, ['chloe']), team('paris', T, ['eve', 'fay'])];
    const { db, rows } = await teamRulesRows({ teams: { rows: [lyonOut, ...others] } });
    // Base: broken 1, warn.
    expect(rows).toEqual([
      { key: 'teamRules', level: 'ok', values: { broken: 0, missing: 0 }, tournamentId: T },
    ]);
    // No new read: the roster read already holds `out_status` (a page, then the empty one).
    const roster = [TEAM_ROSTER_SELECT, TEAM_ROSTER_SELECT];
    expect(selectsFor(db.from, 'teams')).toEqual(['tournament_id', ...roster]);
    // The count read leaves Lyon out by its filter; the row's skip leaves it out of the verdicts.
    expect(filtersFor(db.from, 'teams', 'is')).toEqual([['out_status', null]]);
  });

  // Call 10: an archive restored raw. Never an all-clear: each team misses data.
  it('stored rules that cannot be read: each team counted missing', async () => {
    const { rows } = await teamRulesRows({
      tournaments: { rows: [tournament(T, 'team', { kind: 'size' }, 1)] },
    });
    expect(rows[0]?.values).toEqual({ broken: 0, missing: 3 });
  });

  // A rule and no team: "every team meets" would be a vacuous all-clear; unreadable rules too.
  it.each([
    ['a rule', RULES],
    ['rules that cannot be read', { kind: 'size' }],
  ])('%s and no team: no row', async (_story, teamRules) => {
    const { db, rows } = await teamRulesRows({
      tournaments: { rows: [tournament(T, 'team', teamRules, 1)] },
      teams: { rows: [] },
    });
    expect(rows).toEqual([]);
    // The cost, written down: the Event's team count, then the one roster read the rule asks for.
    expect(selectsFor(db.from, 'teams')).toEqual(['tournament_id', TEAM_ROSTER_SELECT]);
  });

  // Call 17, the anti-goal: a team Tournament with no rule costs no read beyond the Event's own.
  it('a team Tournament with no rule: no row, and no rules, roster, rating or acceptance read', async () => {
    const { db, rows } = await teamRulesRows({
      tournaments: { rows: [tournament(SABRE, 'team', [], 1)] },
    });
    expect(rows).toEqual([]);
    expect(selectsFor(db.from, 'tournaments')).toEqual([EVENT_TOURNAMENTS]);
    expect(selectsFor(db.from, 'teams')).toEqual(['tournament_id']);
    expect(queriedTables(db.from)).not.toContain('team_member_ratings');
    expect(queriedTables(db.from)).not.toContain('team_rule_exceptions');
  });

  it('an Event of individual Tournaments reads no team rule', async () => {
    const { db, rows } = await teamRulesRows({
      tournaments: { rows: [tournament('t-ind', 'individual', [], 1)] },
    });
    expect(rows).toEqual([]);
    expect(selectsFor(db.from, 'tournaments')).toEqual([EVENT_TOURNAMENTS]);
  });
});

const snapshot = (
  overrides: Partial<ReadinessTournamentSnapshot> = {},
): ReadinessTournamentSnapshot => ({
  ...readyTournament({ id: T, name: 'Team Longsword', entrantKind: 'team', teamCount: 3 }),
  hasPoolPhase: false,
  hasElimPhase: false,
  poolCount: 0,
  boutCount: 0,
  ...overrides,
});

describe('teamRulesCheck', () => {
  // The panel omits a vacuous check rather than reporting it green (`event-readiness.ts`).
  it('no rule: no row, never an ok', () => {
    expect(teamRulesCheck(snapshot())).toEqual([]);
  });

  it('a rule and no team: no row, never an ok', () => {
    expect(
      teamRulesCheck(snapshot({ teamCount: 0, teamRules: { broken: 0, missing: 0 } })),
    ).toEqual([]);
  });

  it.each([
    [{ broken: 0, missing: 0 }, 'ok'],
    [{ broken: 1, missing: 0 }, 'warn'],
    [{ broken: 0, missing: 2 }, 'warn'],
  ])('%o: %s', (teamRules, level) => {
    expect(teamRulesCheck(snapshot({ teamRules }))).toEqual([
      { key: 'teamRules', level, values: teamRules, tournamentId: T },
    ]);
  });

  // C12: two counts, never a team's name or a rule's kind.
  it('its values are the two counts, and nothing else', () => {
    const [row] = teamRulesCheck(snapshot({ teamRules: { broken: 2, missing: 1 } }));
    expect(Object.keys(row?.values ?? {}).sort()).toEqual(['broken', 'missing']);
    expect(Object.values(row?.values ?? {}).every((value) => typeof value === 'number')).toBe(true);
  });

  // The row does not wait for a format: a team breaks its rules before any Pool is drawn.
  it('is checked before the Tournament has a format, and warns without blocking', () => {
    const report = computeEventReadiness({
      liceCount: 1,
      licesWithoutScorer: 0,
      pendingReviewCount: 0,
      tournaments: [snapshot({ teamRules: { broken: 1, missing: 0 } })],
      roster: {
        activeFighterCount: 0,
        withoutClub: 0,
        withoutRatingsId: 0,
        withoutGlobalIdentity: 0,
      },
    });
    expect(report.checks.map((check) => [check.key, check.level])).toContainEqual([
      'teamRules',
      'warn',
    ]);
    expect(report.checks.find((check) => check.key === 'phases_generated')?.level).toBe('warn');
  });
});

describe('the fold of the counts into the snapshot', () => {
  const rows = (teamRules: ReadinessRows['teamRules']): ReadinessRows => ({
    liceIds: ['l1'],
    scoredLiceIds: [],
    pendingReviews: [],
    pooledRegistrationIds: [],
    poolPlaces: new Map(),
    tournaments: [
      { id: T, name: 'Team Longsword', ruleset_code: 'TF_v1', entrant_kind: 'team' },
      { id: SABRE, name: 'Team Sabre', ruleset_code: 'TF_v1', entrant_kind: 'team' },
    ],
    teams: [],
    teamRules,
    registrations: [],
    persons: [],
    phases: [],
    pools: [],
    swissRounds: [],
    matches: [],
    refereeAssignments: [],
  });

  it('carries the counts of a Tournament with a rule; none for one without', () => {
    const [ruled, plain] = buildReadinessSnapshot(
      rows(new Map([[T, { broken: 1, missing: 2 }]])),
    ).tournaments;
    expect(ruled?.teamRules).toEqual({ broken: 1, missing: 2 });
    expect(plain && 'teamRules' in plain).toBe(false);
  });
});
