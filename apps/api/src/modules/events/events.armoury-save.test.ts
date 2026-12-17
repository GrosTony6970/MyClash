/**
 * A team Tournament saves its Armoury (armoury plan, Task 2.3; rulings 1406, 1422; call 3):
 * through the REAL `updateTournament` over seeded tables (`rules-write.fixtures`), and its DTO's
 * schema. Without the wiring, deleting the calls in `updateTournament` would leave every test of
 * `armoury-stock.test.ts` green.
 *
 * The story: Léa's "Team Multi-weapon" (teams of 3, longsword) lists 4 longswords and 2 of her
 * own "Sidesword + rotella". An individual Tournament has no Armoury, and a switch to individual
 * switches it off.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as MatchRuleset from '../phases/match-ruleset';
import { writesTo } from '../../common/testing/supabase-chain';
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
  weapon_catalog: { rows: [{ name: 'Longsword', active: true }] },
};
const TEAM: Row = {
  ...ON_TF_1_0_0,
  entrant_kind: 'team',
  team_default_size: 3,
  max_waitlist: null,
  weapon: 'Longsword',
  team_rules: [],
  seat_weapons: [],
  armoury: null,
};
const INDIVIDUAL: Row = { ...ON_TF_1_0_0, entrant_kind: 'individual', armoury: null };
const STOCK = [
  { name: 'longsword', count: 4 },
  { name: 'Sidesword + rotella', count: 2 },
];

const save = (row: Row, body: Row) => {
  const h = harness(row, {}, CATALOG);
  return { h, done: h.svc.updateTournament('t1', body as never, 'u1') };
};
const written = (h: ReturnType<typeof harness>) => writesTo(h.db, 'tournaments')[0]?.row as Row;

describe('the save of an Armoury', () => {
  it('writes the list respelled by the weapon list', async () => {
    const { h, done } = save(TEAM, { armoury: STOCK });
    await done;
    expect(written(h)['armoury']).toEqual([
      { name: 'Longsword', count: 4 },
      { name: 'Sidesword + rotella', count: 2 },
    ]);
  });

  it('a PATCH without the Armoury writes no armoury key', async () => {
    const { h, done } = save({ ...TEAM, armoury: [{ name: 'Rapier', count: 2 }] }, { name: 'X' });
    await done;
    expect(written(h)).not.toHaveProperty('armoury');
  });

  it('switches the Armoury off with null', async () => {
    const { h, done } = save(
      { ...TEAM, armoury: [{ name: 'Rapier', count: 2 }] },
      { armoury: null },
    );
    await done;
    expect(written(h)['armoury']).toBeNull();
  });

  it('refuses an Armoury beside a stored weapon per seat, and writes nothing', async () => {
    const { h, done } = save({ ...TEAM, seat_weapons: ['Rapier'] }, { armoury: STOCK });
    const { status, body } = await refusal(done);
    expect({ status, code: body['code'] }).toEqual({
      status: 400,
      code: 'armoury_with_seat_weapons',
    });
    expect(writesTo(h.db, 'tournaments')).toEqual([]);
  });

  it('answers the 400 when the database refuses the pair (two tabs saved at once)', async () => {
    const h = harness(
      TEAM,
      {},
      {
        ...CATALOG,
        tournaments: [
          { data: TEAM, error: null },
          {
            data: null,
            error: {
              code: '23514',
              message:
                'new row for relation "tournaments" violates check constraint "tournaments_one_weapon_source"',
            },
          },
        ],
      },
    );
    const { status, body } = await refusal(
      h.svc.updateTournament('t1', { armoury: STOCK } as never, 'u1'),
    );
    expect({ status, code: body['code'] }).toEqual({
      status: 400,
      code: 'armoury_with_seat_weapons',
    });
  });
});

describe('the kind judges the Armoury', () => {
  it('an individual Tournament with an Armoury: 400 entrant_kind_field, nothing written', async () => {
    const { h, done } = save(INDIVIDUAL, { armoury: STOCK });
    const { status, body } = await refusal(done);
    expect(status).toBe(400);
    expect(body).toEqual({
      code: 'entrant_kind_field',
      field: 'armoury',
      message: 'An individual Tournament has no Armoury.',
    });
    expect(writesTo(h.db, 'tournaments')).toEqual([]);
  });

  it('an individual Tournament with null: taken', async () => {
    const { h, done } = save(INDIVIDUAL, { armoury: null });
    await done;
    expect(written(h)['armoury']).toBeNull();
  });

  it('a switch to individual switches the Armoury off', async () => {
    const { h, done } = save(
      { ...TEAM, armoury: [{ name: 'Rapier', count: 2 }] },
      { entrantKind: 'individual' },
    );
    await done;
    expect(written(h)).toHaveProperty('armoury', null);
  });
});

describe("the DTO's schema", () => {
  const parse = (armoury: unknown) => UpdateTournamentDto.schema.safeParse({ armoury });
  const many = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ name: `Weapon ${i + 1}`, count: 1 }));

  it('takes null, a list of 1 to 20, a name of 60 and a count of 99', () => {
    expect(parse(null).success).toBe(true);
    expect(parse(many(1)).success).toBe(true);
    expect(parse(many(20)).success).toBe(true);
    expect(parse([{ name: 'R'.repeat(60), count: 99 }]).success).toBe(true);
  });

  it('refuses an empty list, 21 types, a blank or 61-character name, a count of 0, 100 or 1.5', () => {
    expect(parse([]).success).toBe(false);
    expect(parse(many(21)).success).toBe(false);
    expect(parse([{ name: '  ', count: 1 }]).success).toBe(false);
    expect(parse([{ name: 'R'.repeat(61), count: 1 }]).success).toBe(false);
    for (const count of [0, 100, 1.5])
      expect(parse([{ name: 'Rapier', count }]).success).toBe(false);
  });

  it('refuses a key it does not know', () => {
    expect(parse([{ name: 'Rapier', count: 1, faces: 6 }]).success).toBe(false);
  });
});
