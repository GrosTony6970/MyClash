/**
 * The one reader of a team Tournament's weapon per number (slice 7c, Call 63). The story: "Team
 * Mixed" names number 1 Longsword and number 4 Sabre; numbers 2 and 3 have no label.
 */
import { describe, expect, it } from 'vitest';
import {
  matchWeaponsField,
  matchWeaponsOf,
  SEAT_WEAPONS_MAX,
  seatWeaponOf,
  seatWeaponsField,
  seatWeaponsOf,
  sideWeaponsOf,
} from './seat-weapons';

describe('seatWeaponsOf', () => {
  it('reads a label per number: a blank is no label, and the trailing nulls are dropped', () => {
    expect(seatWeaponsOf(['Longsword', ' ', null, 'Sabre', null])).toEqual([
      'Longsword',
      null,
      null,
      'Sabre',
    ]);
  });

  it('trims a name, and an entry that is no string is no label', () => {
    expect(seatWeaponsOf(['  Rapier ', 7, { name: 'Sabre' }, 'Messer'])).toEqual([
      'Rapier',
      null,
      null,
      'Messer',
    ]);
  });

  it('a value that is no list reads as no label', () => {
    expect(seatWeaponsOf('x')).toEqual([]);
    expect(seatWeaponsOf(null)).toEqual([]);
    expect(seatWeaponsOf(undefined)).toEqual([]);
    expect(seatWeaponsOf({ 0: 'Rapier' })).toEqual([]);
  });

  it('reads at most 10 numbers', () => {
    const twelve = Array.from({ length: 12 }, (_, i) => `Weapon ${i + 1}`);
    expect(SEAT_WEAPONS_MAX).toBe(10);
    expect(seatWeaponsOf(twelve)).toEqual(twelve.slice(0, 10));
  });

  it('a list of nulls only is no label', () => {
    expect(seatWeaponsOf([null, ' ', null])).toEqual([]);
  });
});

describe('seatWeaponOf', () => {
  const list = ['Longsword', 'Rapier', null, 'Sabre'];

  it('the label of one number: entry N is number N', () => {
    expect(seatWeaponOf(list, 1)).toBe('Longsword');
    expect(seatWeaponOf(list, 2)).toBe('Rapier');
    expect(seatWeaponOf(list, 4)).toBe('Sabre');
  });

  it('null for a number with no label, past the list, below 1, or with no list', () => {
    expect(seatWeaponOf(list, 3)).toBeNull();
    expect(seatWeaponOf(list, 5)).toBeNull();
    expect(seatWeaponOf(list, 0)).toBeNull();
    expect(seatWeaponOf(list, -1)).toBeNull();
    expect(seatWeaponOf(undefined, 2)).toBeNull();
  });

  it('a raw value that is no list of names gives no label: never a character, never an object', () => {
    expect(seatWeaponOf('Rapier', 1)).toBeNull();
    expect(seatWeaponOf([{}], 1)).toBeNull();
    expect(seatWeaponOf({ 0: 'Rapier' }, 1)).toBeNull();
    expect(seatWeaponOf([7, ' Sabre '], 1)).toBeNull();
    expect(seatWeaponOf([7, ' Sabre '], 2)).toBe('Sabre');
  });
});

describe('seatWeaponsField', () => {
  it('the wire carries the list only when it holds a label', () => {
    expect(seatWeaponsField(['Rapier'])).toEqual({ seatWeapons: ['Rapier'] });
    expect(seatWeaponsField([null, 'Rapier', null])).toEqual({ seatWeapons: [null, 'Rapier'] });
  });

  it('no label, no key', () => {
    expect(seatWeaponsField([null])).toEqual({});
    expect(seatWeaponsField([])).toEqual({});
    expect(seatWeaponsField(undefined)).toEqual({});
  });
});

/** A bout's Match weapons (the Armoury, armoury plan Task 3.1; rulings 1405, 1418). */
describe('matchWeaponsOf', () => {
  it('reads nothing from what holds no label', () => {
    expect(matchWeaponsOf('x')).toBeNull();
    expect(matchWeaponsOf('unknown')).toBeNull();
    expect(matchWeaponsOf({})).toBeNull();
    expect(matchWeaponsOf([])).toBeNull();
    expect(matchWeaponsOf({ red: [], blue: [null] })).toBeNull();
  });

  it('reads each side through seatWeaponsOf, a damaged side as none', () => {
    expect(matchWeaponsOf({ red: ['Rapier'], blue: 7 })).toEqual({ red: ['Rapier'], blue: [] });
  });

  it('the wire carries the field only when the bout holds one', () => {
    const weapons = { red: ['Rapier'], blue: [] };
    expect(matchWeaponsField(weapons)).toEqual({ matchWeapons: weapons });
    expect(matchWeaponsField(null)).toEqual({});
  });
});

describe('sideWeaponsOf', () => {
  it('reads the weapon per number when the bout has no Match weapons', () => {
    expect(sideWeaponsOf({ seatWeapons: ['Sabre'] }, 'red')).toEqual(['Sabre']);
  });

  it('reads the bout’s own list, and never falls back per side', () => {
    const source = { matchWeapons: { red: [null, 'Rapier'], blue: [] }, seatWeapons: ['Sabre'] };
    expect(sideWeaponsOf(source, 'red')).toEqual([null, 'Rapier']);
    expect(sideWeaponsOf(source, 'blue')).toEqual([]);
  });

  it('falls back to the weapon per number when the Match weapons are damaged or unknown', () => {
    expect(sideWeaponsOf({ matchWeapons: 'unknown', seatWeapons: ['Sabre'] }, 'blue')).toEqual([
      'Sabre',
    ]);
    expect(sideWeaponsOf({ matchWeapons: { red: 3 }, seatWeapons: ['Sabre'] }, 'red')).toEqual([
      'Sabre',
    ]);
  });
});
