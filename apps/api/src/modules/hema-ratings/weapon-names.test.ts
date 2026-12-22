import { beforeEach, describe, expect, it } from 'vitest';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { mockSupabase, queriedTables, selectsFor } from '../../common/testing/supabase-chain';
import { ratingNamesOf, readWeaponNames, weaponOfDivision } from './weapon-names';

const CATALOG = [
  { name: 'Sidesword', hemaNames: ['Sidesword', 'Single Sidesword'] },
  { name: 'Sword & Buckler', hemaNames: ['Sword and Buckler'] },
  { name: 'Messer', hemaNames: [] },
];

describe('readWeaponNames', () => {
  beforeEach(quietFailedCalls);

  it('reads every weapon with its links, a deactivated one too', async () => {
    const db = mockSupabase({
      weapon_catalog: {
        rows: [
          { name: 'Rapier', active: true, hema_ratings_names: ['Single Rapier'] },
          { name: 'Messer', active: false, hema_ratings_names: [] },
        ],
      },
    });

    await expect(readWeaponNames(db.service as never)).resolves.toEqual([
      { name: 'Rapier', hemaNames: ['Single Rapier'] },
      { name: 'Messer', hemaNames: [] },
    ]);
    expect(queriedTables(db.from)).toEqual(['weapon_catalog']);
    expect(selectsFor(db.from, 'weapon_catalog')).toEqual(['name, hema_ratings_names']);
  });

  it('throws a failed read as a fault', async () => {
    const db = mockSupabase({
      weapon_catalog: { data: null, error: { message: 'secret db text', code: '57014' } },
    });

    await expect(readWeaponNames(db.service as never)).rejects.toThrow(
      'the read of weapon_catalog: query_canceled (57014)',
    );
  });
});

describe('ratingNamesOf', () => {
  it.each([
    [' sword & buckler ', ['Sword & Buckler', 'Sword and Buckler']],
    ['Sword  &  Buckler', ['Sword & Buckler', 'Sword and Buckler']],
    // The spellings the super admin's save takes for one weapon.
    ['Sword-&-Buckler', ['Sword & Buckler', 'Sword and Buckler']],
    ['Messer', ['Messer']],
    ['Katana', ['Katana']],
    ['Single Sidesword', ['Single Sidesword']],
  ])('%j is looked for as %j', (weapon, names) => {
    expect(ratingNamesOf(CATALOG, weapon)).toEqual(names);
  });
});

describe('weaponOfDivision', () => {
  const DIVISIONS = [
    { name: 'Sidesword', hemaNames: ['Sidesword', 'Single Sidesword'] },
    { name: 'Sword & Buckler', hemaNames: ['Sword and Buckler', 'Arming Sword & Buckler'] },
    { name: 'Sidesword & Buckler', hemaNames: [] },
    { name: 'Rapier & Dagger', hemaNames: ['Rapier and Dagger'] },
    { name: 'Longsword', hemaNames: ['Longsword'] },
    { name: 'Dagger', hemaNames: [] },
    { name: 'Messer', hemaNames: [] },
    { name: 'Singlestick', hemaNames: [] },
  ];

  it.each([
    ['Mixed Steel Longsword (Tier A)', 'Longsword'],
    ['Mixed Steel Rapier & Dagger', 'Rapier & Dagger'],
    ['Mixed Steel Sidesword & Buckler', 'Sidesword & Buckler'],
    ['Mixed Steel Arming Sword & Buckler', 'Sword & Buckler'],
    ["Mixed & Men's  Singlestick", 'Singlestick'],
    ["Mixed  &  Men's Singlestick", 'Singlestick'],
    ['Mixed Any Material Dagger', 'Dagger'],
    ['Mixed Any Material Rondell Dagger', null],
    ['Mixed Steel Single Sidesword (Adult Open)', 'Sidesword'],
    ["Mixed & Men's Steel Sword and Buckler", 'Sword & Buckler'],
    ['Mixed & Men’s Steel Sword and Buckler', 'Sword & Buckler'],
    ['Mixed Steel Sword & Buckler', 'Sword & Buckler'],
    ["Women's Synthetic Messer", 'Messer'],
    ["MEN'S NYLON  messer", 'Messer'],
    ['Mixed Steel Glaive', null],
    ['Mixed Steel', null],
  ])('%s is %s', (division, weapon) => {
    expect(weaponOfDivision(DIVISIONS, division)).toBe(weapon);
  });
});
