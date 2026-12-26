/**
 * A referee's own page reads every bout she worked, over every Event: her duties, their clocks,
 * their cards, their protests, the names of their Fighters and of her co-referees, and her skills.
 * Anna refereed 201 bouts: each list of ids is read in pieces, page after page by id (a single
 * `.in()` of a career outgrows the request line). A refused read is a fault, never a page of zeros
 * or unknown names; the protests alone are best-effort (their own test, `fighters.service.test.ts`).
 */
import { describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { READ_PAGE } from '../../common/postgrest-in-list';
import { failCall, lostOf } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { FightersService } from './fighters.service';

/** A duty: the first read of her page is hers, the last of its first part everybody's on her bouts. */
const DUTIES = 'id, person_id, scope_type, role, pool_id, lice_id, match_id';
const HER_BOUTS =
  'id, scheduled_at, match_number_label, pool_id, lice_id, pools(sort_order), bracket_slots(round), phases(type, round, config_json, tournaments(id, name, weapon, scoring_config_json, status, events(id, name, event_kind, status)))';

const SPRING = { id: 'e-spring', name: 'Spring Open', event_kind: 'standard', status: 'published' };
const ids = (count: number) =>
  Array.from({ length: count }, (_, n) => `m-${String(n + 1).padStart(3, '0')}`);

const duty = (matchId: string) => ({
  id: `ra-${matchId}`,
  match_id: matchId,
  person_id: 'gp-anna',
  role: 'arbitre_declarant',
  scope_type: 'match',
  pool_id: null,
  lice_id: null,
});

// One row serves the three reads of `matches` (the double ignores the projection).
const bout = (matchId: string) => ({
  id: matchId,
  status: 'completed',
  scheduled_at: null,
  pool_id: null,
  lice_id: null,
  pools: null,
  bracket_slots: null,
  phases: {
    type: 'pool',
    config_json: null,
    tournaments: {
      id: 't-ls',
      name: 'Longsword',
      weapon: 'longsword',
      scoring_config_json: null,
      status: 'published',
      events: SPRING,
    },
  },
  duration_active_ms: 60_000,
  match_events: [],
  red_registration_id: `r-${matchId}`,
  blue_registration_id: null,
  red_team_id: null,
  blue_team_id: null,
  red_score: 5,
  blue_score: 3,
  winner_registration_id: `r-${matchId}`,
  winner_team_id: null,
  match_rules: { ruleset_config: {} },
});

function tables(matchIds: string[]): Record<string, TableSeed> {
  return {
    referee_assignments: { rows: matchIds.map(duty) as never },
    matches: { rows: matchIds.map(bout) as never },
    match_penalties: {
      rows: matchIds.map((id) => ({ id: `mp-${id}`, match_id: id, card: 'yellow', voided: false })),
    },
    match_protests: { rows: [] },
    registrations: {
      rows: matchIds.map((id) => ({
        id: `r-${id}`,
        persons: { given_name: 'Ben', family_name: id, global_persons: null },
      })) as never,
    },
    referee_skills: {
      rows: [{ id: 'arbitre_declarant', name: 'Lead referee', color: 'blue' }],
    },
  };
}

/**
 * The same, each bout with a co-referee of its own (Lea, the assessor): her page names 201
 * co-referees (B11b review, minor 2).
 */
function withCoReferees(matchIds: string[]): Record<string, TableSeed> {
  const lea = (matchId: string) => ({
    ...duty(matchId),
    id: `ra-${matchId}-lea`,
    person_id: `gp-lea-${matchId}`,
    role: 'arbitre_assesseur',
  });
  return {
    ...tables(matchIds),
    referee_assignments: { rows: [...matchIds.map(duty), ...matchIds.map(lea)] as never },
    global_persons: {
      rows: matchIds.map((id) => ({ id: `gp-lea-${id}`, given_name: 'Lea', family_name: id })),
    },
  };
}

function page(matchIds: string[], seed: Record<string, TableSeed> = tables(matchIds)) {
  const db = mockSupabase(seed);
  const service = new FightersService(db as never, {} as never);
  vi.spyOn(
    service as unknown as { resolveMyGlobalPersonId: () => Promise<string> },
    'resolveMyGlobalPersonId',
  ).mockResolvedValue('gp-anna');
  return { db, stats: () => service.getMyRefereeStats('user-anna') };
}

/** The length of each `.in()` piece `table` was read with, in order. */
const piecesOf = (db: ReturnType<typeof mockSupabase>, table: string) =>
  filtersFor(db.from, table, 'in').map(([column, piece]) => [column, (piece as []).length]);

const TWO_PIECES = (column: string) => [
  [column, 200],
  [column, 200],
  [column, 1],
  [column, 1],
];

describe("a referee's own page reads a career of bouts", () => {
  it('reads 201 bouts in pieces of ids, page after page by id, and counts every one', async () => {
    const { db, stats } = page(ids(201));

    const answer = await stats();

    expect(answer.totalMatches).toBe(201);
    expect(answer.cards).toEqual({ yellow: 201, red: 0, black: 0 });
    expect(answer.history).toHaveLength(201);
    expect(answer.history?.every((entry) => entry.redFighterName?.startsWith('Ben m-'))).toBe(true);
    // Her duties and everybody's on these bouts; the bouts, their clocks, their sides; the cards, the
    // protests, the names.
    expect(piecesOf(db, 'referee_assignments')).toEqual([
      ...Array(2).fill(['person_id', 1]),
      ...TWO_PIECES('match_id'),
    ]);
    expect(piecesOf(db, 'matches')).toEqual(Array(3).fill(TWO_PIECES('id')).flat());
    expect(piecesOf(db, 'match_penalties')).toEqual(TWO_PIECES('match_id'));
    // No protest: each piece's first page is empty, and the read of that piece stops there.
    expect(piecesOf(db, 'match_protests')).toEqual([
      ['match_id', 200],
      ['match_id', 1],
    ]);
    expect(piecesOf(db, 'registrations')).toEqual(TWO_PIECES('id'));
    for (const table of ['match_penalties', 'registrations']) {
      expect(filtersFor(db.from, table, 'order')).toEqual(Array(4).fill(['id']));
      expect(filtersFor(db.from, table, 'limit')).toEqual(Array(4).fill([READ_PAGE]));
    }
    // Her own duties' two pages, then the four of the duties on these bouts.
    expect(filtersFor(db.from, 'referee_assignments', 'order')).toEqual(Array(6).fill(['id']));
    expect(filtersFor(db.from, 'referee_assignments', 'limit')).toEqual(Array(6).fill([READ_PAGE]));
    expect(filtersFor(db.from, 'match_protests', 'limit')).toEqual(Array(2).fill([READ_PAGE]));
    expect(filtersFor(db.from, 'registrations', 'gt')).toEqual([
      ['id', 'r-m-200'],
      ['id', 'r-m-201'],
    ]);
    expect(filtersFor(db.from, 'match_penalties', 'gt')).toEqual([
      ['id', 'mp-m-200'],
      ['id', 'mp-m-201'],
    ]);
    // Only the bouts that are over count.
    expect(filtersFor(db.from, 'matches', 'eq').slice(0, 4)).toEqual(
      Array(4).fill(['status', 'completed']),
    );
  });

  it('counts the bouts of a Pool she held whole, but not the one somebody else took', async () => {
    const matchIds = ids(3);
    const inPool = matchIds.map((id) => ({ ...bout(id), pool_id: 'pool-1' }));
    const { stats } = page(matchIds, {
      ...tables(matchIds),
      referee_assignments: {
        rows: [
          { ...duty('x'), id: 'ra-pool', scope_type: 'pool', match_id: null, pool_id: 'pool-1' },
          { ...duty('m-002'), person_id: 'gp-lea' },
          { ...duty('m-003'), person_id: 'gp-lea', id: 'ra-table', role: 'arbitre_table' },
        ] as never,
      },
      matches: { rows: inPool as never },
      global_persons: { rows: [{ id: 'gp-lea', given_name: 'Lea', family_name: 'L' }] },
    });
    const answer = await stats();
    expect(answer.history?.map((entry) => entry.matchId)).toEqual(['m-001', 'm-003']);
    expect(answer).toMatchObject({
      totalMatches: 2,
      roles: { arbitre_declarant: 2, arbitre_table: 0 },
      // Lea was beside her on one bout, not on the one she took.
      bestBuddies: [{ userId: 'gp-lea', matchesTogether: 1 }],
    });
  });

  // PostgREST can cut a read at 1000 rows and says nothing: her duties are read page after page by
  // id, so a career of 1001 bouts counts every one (closing review of 6b, part 2 M4).
  it('reads her own 1001 duties page after page by id, and counts every bout', async () => {
    const matchIds = Array.from({ length: 1001 }, (_, n) => `m-${String(n + 1).padStart(4, '0')}`);
    const { db, stats } = page(matchIds);

    expect((await stats()).totalMatches).toBe(1001);
    const ownDuties = 3;
    expect(new Set(selectsFor(db.from, 'referee_assignments'))).toEqual(new Set([DUTIES]));
    expect(selectsFor(db.from, 'matches')[0]).toBe(HER_BOUTS);
    expect(filtersFor(db.from, 'referee_assignments', 'in').slice(0, ownDuties)).toEqual(
      Array(ownDuties).fill(['person_id', ['gp-anna']]),
    );
    expect(filtersFor(db.from, 'referee_assignments', 'order').slice(0, ownDuties)).toEqual(
      Array(ownDuties).fill(['id']),
    );
    expect(filtersFor(db.from, 'referee_assignments', 'gt').slice(0, 2)).toEqual([
      ['id', 'ra-m-1000'],
      ['id', 'ra-m-1001'],
    ]);
    expect(filtersFor(db.from, 'referee_assignments', 'limit').slice(0, ownDuties)).toEqual(
      Array(ownDuties).fill([READ_PAGE]),
    );
  });

  it("reads her 201 co-referees' names in pieces of ids, page after page by id", async () => {
    const matchIds = ids(201);
    const { db, stats } = page(matchIds, withCoReferees(matchIds));

    const answer = await stats();

    expect(answer.bestBuddies.map((buddy) => buddy.displayName)).toEqual(
      ['m-001', 'm-002', 'm-003', 'm-004', 'm-005'].map((id) => `Lea ${id}`),
    );
    expect(answer.history?.[0]?.coReferees.map((coRef) => coRef.name)).toEqual(['Lea m-001']);
    expect(selectsFor(db.from, 'global_persons')).toEqual(
      Array(4).fill('id, given_name, family_name'),
    );
    expect(piecesOf(db, 'global_persons')).toEqual(TWO_PIECES('id'));
    expect(filtersFor(db.from, 'global_persons', 'order')).toEqual(Array(4).fill(['id']));
    expect(filtersFor(db.from, 'global_persons', 'limit')).toEqual(Array(4).fill([READ_PAGE]));
    expect(filtersFor(db.from, 'global_persons', 'gt')).toEqual([
      ['id', 'gp-lea-m-200'],
      ['id', 'gp-lea-m-201'],
    ]);
  });

  it("a failed read of her co-referees' names is a fault", async () => {
    quietFailedCalls();
    const matchIds = ids(2);
    const { db, stats } = page(matchIds, withCoReferees(matchIds));
    const made = failCall(db.from, { table: 'global_persons', verb: 'select' });

    await expect(stats()).rejects.toEqual(new OwnWordsError(lostOf('the read of global_persons')));
    expect(made()).toBe(true);
  });

  const DURATIONS =
    'id, duration_active_ms, match_events(type, occurred_at, adjustment_ms, sequence)';
  // Her own duties take two pages (the second empty), then the duties on these bouts.
  const OWN_DUTIES_READ = { table: 'referee_assignments', verb: 'select', nth: 1 } as const;
  const ASSIGNMENTS_BY_MATCH = { table: 'referee_assignments', verb: 'select', nth: 3 } as const;

  it.each([
    ['her own duties', OWN_DUTIES_READ, 'the read of referee_assignments'],
    ['the duties on her bouts', ASSIGNMENTS_BY_MATCH, 'the read of referee_assignments'],
    ['her bouts', { table: 'matches', verb: 'select', columns: HER_BOUTS }, 'the read of matches'],
    [
      'their clocks',
      { table: 'matches', verb: 'select', columns: DURATIONS },
      'the read of matches',
    ],
    ['their cards', { table: 'match_penalties', verb: 'select' }, 'the read of match_penalties'],
    ['their Fighters', { table: 'registrations', verb: 'select' }, 'the read of registrations'],
    ['her skills', { table: 'referee_skills', verb: 'select' }, 'the read of referee_skills'],
  ] as const)('a failed read of %s is a fault', async (_, call, what) => {
    quietFailedCalls();
    const { db, stats } = page(ids(2));
    const made = failCall(db.from, call);

    await expect(stats()).rejects.toEqual(new OwnWordsError(lostOf(what)));
    expect(made()).toBe(true);
  });
});
