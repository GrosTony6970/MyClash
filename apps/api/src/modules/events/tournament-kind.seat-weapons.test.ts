/**
 * The Tournament takes its weapon per number (slice 7c, Calls 61, 71, 72): through the REAL
 * `updateTournament` over seeded tables (`rules-write.fixtures`), and its DTO's schema.
 *
 * The story: Lyon's "Team Mixed" is a team Tournament of teams of 3 (longsword). Marc names number
 * 1 Rapier. An individual Tournament has no seat: a label there is refused before the weapon list is
 * read, and a switch to individual empties the list.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as MatchRuleset from '../phases/match-ruleset';
import { queriedTables, writesTo } from '../../common/testing/supabase-chain';
import { UpdateTournamentDto } from './dto/events.dto';
import { assertOrgRole, harness, ON_TF_1_0_0, refusal, type Row } from './rules-write.fixtures';

vi.mock('../phases/match-ruleset', async (original) => ({
  ...(await original<typeof MatchRuleset>()),
  restampUnstartedMatches: vi.fn(() => Promise.resolve()),
}));

beforeEach(() => {
  vi.clearAllMocks();
  assertOrgRole.mockResolvedValue(undefined);
});

const CATALOG = {
  weapon_catalog: {
    rows: [
      { name: 'Longsword', active: true },
      { name: 'Rapier', active: true },
      { name: 'Sabre', active: true },
    ],
  },
};
const TEAM: Row = {
  ...ON_TF_1_0_0,
  entrant_kind: 'team',
  team_default_size: 3,
  max_waitlist: null,
  weapon: 'Longsword',
  team_rules: [],
  seat_weapons: [],
};
const INDIVIDUAL: Row = { ...ON_TF_1_0_0, entrant_kind: 'individual', seat_weapons: [] };

const save = (row: Row, body: Row) => {
  const h = harness(row, {}, CATALOG);
  return { h, done: h.svc.updateTournament('t1', body as never, 'u1') };
};
const written = (h: ReturnType<typeof harness>) => writesTo(h.db, 'tournaments')[0]?.row as Row;
/** The tables a save asked `from()` for, each with its count. */
const tablesOf = (h: ReturnType<typeof harness>) => {
  const counts: Record<string, number> = {};
  for (const table of queriedTables(h.db.from)) counts[table] = (counts[table] ?? 0) + 1;
  return counts;
};

describe('the kind judges the weapon per number', () => {
  it('an individual Tournament with a label: 400 entrant_kind_field, no weapon list read', async () => {
    const { h, done } = save(INDIVIDUAL, { seatWeapons: ['Rapier'] });
    const { status, body } = await refusal(done);
    expect(status).toBe(400);
    expect(body).toEqual({
      code: 'entrant_kind_field',
      field: 'seatWeapons',
      message: 'An individual Tournament has no seat.',
    });
    expect(queriedTables(h.db.from)).not.toContain('weapon_catalog');
    expect(writesTo(h.db, 'tournaments')).toEqual([]);
  });

  it('an individual Tournament with a list of nulls only: taken, stored as no label', async () => {
    const { h, done } = save(INDIVIDUAL, { seatWeapons: [null] });
    await done;
    expect(written(h)['seat_weapons']).toEqual([]);
  });

  it('a team Tournament names number 1 Rapier: the update writes the list exactly', async () => {
    const { h, done } = save(TEAM, { seatWeapons: ['rapier'] });
    await done;
    expect(written(h)['seat_weapons']).toEqual(['Rapier']);
  });

  it('a switch to individual empties the list: the array [], never the string {}', async () => {
    const { h, done } = save({ ...TEAM, seat_weapons: ['Rapier'] }, { entrantKind: 'individual' });
    await done;
    expect(Array.isArray(written(h)['seat_weapons'])).toBe(true);
    expect(written(h)['seat_weapons']).toEqual([]);
  });
});

describe('the reads of a save (Call 71)', () => {
  const stored: Row = { ...TEAM, seat_weapons: ['Rapier'] };

  it('a PATCH without the list writes no seat_weapons key', async () => {
    const { h, done } = save(stored, { name: 'Team Sabre' });
    await done;
    expect(written(h)).not.toHaveProperty('seat_weapons');
  });

  it('the stored list sent again reads what a PATCH without it reads; a new label adds ONE read', async () => {
    const without = save(stored, { name: 'Team Sabre' });
    await without.done;
    const same = save(stored, { name: 'Team Sabre', seatWeapons: ['Rapier'] });
    await same.done;
    const added = save(stored, { name: 'Team Sabre', seatWeapons: ['Rapier', 'Sabre'] });
    await added.done;

    // The save's reads before 7c, as a literal: a read added to every save goes red here.
    const today = { events: 1, tournaments: 2 };
    expect(tablesOf(without.h)).toEqual(today);
    expect(tablesOf(same.h)).toEqual(today);
    expect(tablesOf(added.h)).toEqual({ ...today, weapon_catalog: 1 });
    for (const run of [without, same, added]) expect(run.h.db.rpc.mock.calls).toEqual([]);
    expect(written(added.h)['seat_weapons']).toEqual(['Rapier', 'Sabre']);
  });
});

describe("the DTO's schema", () => {
  const parse = (seatWeapons: unknown) => UpdateTournamentDto.schema.safeParse({ seatWeapons });

  it('takes a list of names and nulls, up to 10', () => {
    expect(parse([null]).success).toBe(true);
    expect(parse(['Longsword', null, 'Rapier']).success).toBe(true);
    expect(parse(Array.from({ length: 10 }, () => 'Rapier')).success).toBe(true);
  });

  it('refuses 11 entries, an empty name and a blank one', () => {
    expect(parse(Array.from({ length: 11 }, () => 'Rapier')).success).toBe(false);
    expect(parse(['']).success).toBe(false);
    expect(parse(['  ']).success).toBe(false);
  });

  it('takes a name of 100 characters and refuses one of 101', () => {
    expect(parse(['R'.repeat(100)]).success).toBe(true);
    expect(parse(['R'.repeat(101)]).success).toBe(false);
  });
});
