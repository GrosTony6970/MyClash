/**
 * The one reader of a team Tournament's weapon per number (slice 7c, Call 63). The story: "Team
 * Mixed" names number 1 Longsword and number 4 Sabre; numbers 2 and 3 have no label.
 */
import { describe, expect, it } from 'vitest';
import { SEAT_WEAPONS_MAX, seatWeaponOf, seatWeaponsField, seatWeaponsOf } from './seat-weapons';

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
