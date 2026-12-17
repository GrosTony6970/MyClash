/**
 * The Armoury a save writes (armoury plan, Task 2.3; rulings 1406, 1422; calls 3, 11): `armouryColumnOf`
 * over a seeded weapon list, `assertOneWeaponSource`, and the 400 of a write the database refused.
 * The story: Léa's "Team Multi-weapon" lists longswords, sideswords, and her own "Sidesword +
 * rotella", which the shared weapon list does not hold.
 */
import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import {
  filtersFor,
  mockSupabase,
  queriedTables,
  selectsFor,
} from '../../common/testing/supabase-chain';
import { armouryColumnOf, armouryWriteRefusal, assertOneWeaponSource } from './armoury-stock';

const CATALOG = {
  weapon_catalog: {
    rows: [
      { name: 'Longsword', active: true },
      { name: 'Long sword', active: true },
      { name: 'Rapier', active: true },
    ],
  },
};

const columnOf = (armoury?: { name: string; count: number }[] | null) => {
  const db = mockSupabase(CATALOG);
  const body = armoury === undefined ? {} : { armoury };
  return { db, done: armouryColumnOf(db.service, body) };
};
const catalogReads = (db: ReturnType<typeof mockSupabase>) =>
  queriedTables(db.from).filter((table) => table === 'weapon_catalog').length;

function refusalOf(run: () => unknown): Record<string, unknown> {
  try {
    run();
  } catch (error) {
    if (error instanceof BadRequestException) return error.getResponse() as Record<string, unknown>;
    throw error;
  }
  throw new Error('not refused');
}
async function asyncRefusalOf(done: Promise<unknown>) {
  const error = await done.then(
    () => null,
    (e: unknown) => e,
  );
  if (!(error instanceof BadRequestException)) throw new Error('the save was not refused');
  return { status: error.getStatus(), body: error.getResponse() as Record<string, unknown> };
}

describe('armouryColumnOf', () => {
  it('a body without the field writes nothing and reads no weapon list', async () => {
    const { db, done } = columnOf();
    expect(await done).toEqual({});
    expect(catalogReads(db)).toBe(0);
  });

  it('null switches the Armoury off, with no read', async () => {
    const { db, done } = columnOf(null);
    expect(await done).toEqual({ armoury: null });
    expect(catalogReads(db)).toBe(0);
  });

  it("stores a list name in the list's spelling and an own name as typed, in ONE read", async () => {
    const { db, done } = columnOf([
      { name: 'longsword', count: 4 },
      { name: 'Sidesword + rotella', count: 2 },
    ]);
    expect(await done).toEqual({
      armoury: [
        { name: 'Longsword', count: 4 },
        { name: 'Sidesword + rotella', count: 2 },
      ],
    });
    expect(catalogReads(db)).toBe(1);
    expect(selectsFor(db.from, 'weapon_catalog')).toEqual(['name']);
    expect(filtersFor(db.from, 'weapon_catalog', 'eq')).toEqual([['active', true]]);
  });

  it('collapses inner spaces before the read, so "Long   sword" is the list\'s "Long sword"', async () => {
    const { done } = columnOf([{ name: 'long   sword', count: 1 }]);
    expect(await done).toEqual({ armoury: [{ name: 'Long sword', count: 1 }] });
  });

  it('keeps two names the list holds apart as two types', async () => {
    const { done } = columnOf([
      { name: 'long sword', count: 1 },
      { name: 'Longsword', count: 2 },
    ]);
    expect(await done).toEqual({
      armoury: [
        { name: 'Long sword', count: 1 },
        { name: 'Longsword', count: 2 },
      ],
    });
  });

  it('refuses a name twice (case ignored) with its index, before any read', async () => {
    const { db, done } = columnOf([
      { name: 'longsword', count: 1 },
      { name: 'LONGSWORD', count: 2 },
    ]);
    const { status, body } = await asyncRefusalOf(done);
    expect(status).toBe(400);
    expect(body).toEqual({
      code: 'armoury_duplicate',
      index: 1,
      message: 'This weapon is in the Armoury twice.',
    });
    expect(catalogReads(db)).toBe(0);
  });
});

describe('assertOneWeaponSource', () => {
  const ARMOURY = [{ name: 'Rapier', count: 2 }];
  const REFUSED = {
    code: 'armoury_with_seat_weapons',
    message: 'A Tournament has an Armoury or a weapon per seat, not both.',
  };

  it('refuses an Armoury sent beside a stored weapon per seat', () => {
    expect(
      refusalOf(() => assertOneWeaponSource({ seat_weapons: ['Rapier'] }, { armoury: ARMOURY })),
    ).toEqual(REFUSED);
  });

  it('takes the Armoury when the same body empties the weapon per seat', () => {
    expect(() =>
      assertOneWeaponSource({ seat_weapons: ['Rapier'] }, { armoury: ARMOURY, seatWeapons: [] }),
    ).not.toThrow();
    expect(() =>
      assertOneWeaponSource({ seat_weapons: [] }, { armoury: ARMOURY, seatWeapons: [null] }),
    ).not.toThrow();
  });

  it('refuses a weapon per seat sent beside a stored Armoury', () => {
    expect(
      refusalOf(() => assertOneWeaponSource({ armoury: ARMOURY }, { seatWeapons: ['Rapier'] })),
    ).toEqual(REFUSED);
  });

  it('takes a weapon per seat when the same body switches the Armoury off', () => {
    expect(() =>
      assertOneWeaponSource({ armoury: ARMOURY }, { armoury: null, seatWeapons: ['Rapier'] }),
    ).not.toThrow();
  });

  it('judges the stored pair when the body sends neither', () => {
    expect(() =>
      assertOneWeaponSource({ armoury: ARMOURY, seat_weapons: ['Rapier'] }, {}),
    ).toThrow();
    expect(() => assertOneWeaponSource({ armoury: ARMOURY, seat_weapons: [] }, {})).not.toThrow();
  });
});

describe('armouryWriteRefusal', () => {
  const VIOLATION =
    'new row for relation "tournaments" violates check constraint "tournaments_one_weapon_source"';

  it('answers the check of 0324 with the 400 of the API', () => {
    const answer = armouryWriteRefusal({ code: '23514', message: VIOLATION });
    expect(answer?.getStatus()).toBe(400);
    expect(answer?.getResponse()).toMatchObject({ code: 'armoury_with_seat_weapons' });
  });

  it('answers nothing for another check, another code or no error', () => {
    expect(
      armouryWriteRefusal({
        code: '23514',
        message: 'violates check constraint "tournaments_armoury_shape"',
      }),
    ).toBeNull();
    expect(armouryWriteRefusal({ code: '23505', message: VIOLATION })).toBeNull();
    expect(armouryWriteRefusal(null)).toBeNull();
  });
});
