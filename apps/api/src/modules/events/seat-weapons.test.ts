/**
 * The weapon per number a save writes (slice 7c, Call 61): `seatWeaponsColumnOf` over a seeded
 * weapon list. The story: Marc's "Team Mixed" names a weapon per number. Messer was on the list
 * when he named it for number 1, and the super admin has deactivated it since.
 */
import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import {
  filtersFor,
  mockSupabase,
  queriedTables,
  selectsFor,
} from '../../common/testing/supabase-chain';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { seatWeaponsColumnOf } from './seat-weapons';

const CATALOG = {
  weapon_catalog: {
    rows: [
      { name: 'Longsword', active: true },
      { name: 'Rapier', active: true },
      { name: 'Sabre', active: true },
      { name: 'Messer', active: false },
    ],
  },
};

const columnOf = (stored: unknown, seatWeapons?: (string | null)[]) => {
  const db = mockSupabase(CATALOG);
  const body = seatWeapons === undefined ? {} : { seatWeapons };
  return { db, done: seatWeaponsColumnOf(db.service, stored, body) };
};
const catalogReads = (db: ReturnType<typeof mockSupabase>) =>
  queriedTables(db.from).filter((table) => table === 'weapon_catalog').length;

async function refusalOf(done: Promise<unknown>) {
  const error = await done.then(
    () => null,
    (e: unknown) => e,
  );
  if (!(error instanceof BadRequestException)) throw new Error('the save was not refused');
  return { status: error.getStatus(), body: error.getResponse() as Record<string, unknown> };
}

describe('seatWeaponsColumnOf', () => {
  it('a body without the field writes nothing and reads no weapon list', async () => {
    const { db, done } = columnOf(['Rapier']);
    expect(await done).toEqual({});
    expect(catalogReads(db)).toBe(0);
  });

  it('new labels are stored in the catalog spelling, in ONE read of the active list', async () => {
    const { db, done } = columnOf([], ['longsword', null, 'RAPIER']);
    expect(await done).toEqual({ seat_weapons: ['Longsword', null, 'Rapier'] });
    expect(catalogReads(db)).toBe(1);
    expect(selectsFor(db.from, 'weapon_catalog')).toEqual(['name']);
    expect(filtersFor(db.from, 'weapon_catalog', 'eq')).toEqual([['active', true]]);
  });

  it('Messer, deactivated since, stays on its number; Rapier, new, is resolved', async () => {
    const { db, done } = columnOf(['Messer'], ['Messer', 'rapier']);
    expect(await done).toEqual({ seat_weapons: ['Messer', 'Rapier'] });
    expect(catalogReads(db)).toBe(1);
  });

  it('the stored labels sent again read no weapon list', async () => {
    const { db, done } = columnOf(['Messer'], ['Messer']);
    expect(await done).toEqual({ seat_weapons: ['Messer'] });
    expect(catalogReads(db)).toBe(0);
  });

  it('Messer moved to another number is a new label there: refused', async () => {
    const { done } = columnOf(['Messer'], [null, 'Messer']);
    expect((await refusalOf(done)).body).toMatchObject({ code: 'seat_weapon_unknown', seat: 2 });
  });

  it('the trailing nulls are dropped', async () => {
    expect(await columnOf([], [null, 'Rapier', null]).done).toEqual({
      seat_weapons: [null, 'Rapier'],
    });
  });

  it('a list of nulls only is no label: [] the array, and no read', async () => {
    const { db, done } = columnOf(['Rapier'], [null, null]);
    expect(await done).toEqual({ seat_weapons: [] });
    expect(catalogReads(db)).toBe(0);
  });

  it('a name off the weapon list: 400 seat_weapon_unknown with its number and value', async () => {
    const { status, body } = await refusalOf(columnOf([], ['Rapier', 'Lightsaber']).done);
    expect(status).toBe(400);
    expect(body).toEqual({
      code: 'seat_weapon_unknown',
      seat: 2,
      value: 'Lightsaber',
      message: 'Number 2: the weapon "Lightsaber" is not an active catalog entry.',
    });
  });

  it('the first unknown name is the one named', async () => {
    const { body } = await refusalOf(columnOf([], ['Lightsaber', 'Katana']).done);
    expect(body).toMatchObject({ seat: 1, value: 'Lightsaber' });
  });

  it('a failed read is a fault in our words (databaseFailed), never "unknown"', async () => {
    quietFailedCalls();
    const db = mockSupabase({
      weapon_catalog: { data: null, error: { code: '08006', message: 'connection lost' } },
    });
    const answer = await seatWeaponsColumnOf(db.service, [], { seatWeapons: ['Rapier'] }).catch(
      (e: unknown) => e,
    );
    expect(answer).toBeInstanceOf(OwnWordsError);
    expect((answer as Error).message).toBe(
      'the read of weapon_catalog: connection_failure (08006)',
    );
  });
});
