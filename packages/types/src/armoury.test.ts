import { describe, expect, it } from 'vitest';
import {
  ARMOURY_COUNT_MAX,
  ARMOURY_NAME_MAX,
  ARMOURY_TYPES_MAX,
  armouryKey,
  armouryName,
  armouryOf,
  armouryRefusal,
  type ArmouryWeapon,
} from './armoury';

/** The Armoury's stock (armoury plan, Task 2.1; spec calls 11-12). */
describe('armouryOf', () => {
  it('reads no Armoury from anything that is not a list', () => {
    expect(armouryOf(null)).toBeNull();
    expect(armouryOf(undefined)).toBeNull();
    expect(armouryOf('x')).toBeNull();
    expect(armouryOf({})).toBeNull();
  });

  it('reads an empty list as an empty stock', () => {
    expect(armouryOf([])).toEqual([]);
  });

  it('trims the names and drops an entry with no name or no whole count of 1 to 99', () => {
    expect(
      armouryOf([
        { name: ' Rapier ', count: 2 },
        { name: '', count: 1 },
        { name: 'Sabre', count: 0 },
        { name: 'Dussack', count: 100 },
        { name: 'Messer', count: 1.5 },
        { name: 7, count: 1 },
        7,
        null,
      ]),
    ).toEqual([{ name: 'Rapier', count: 2 }]);
  });
});

describe('armouryName', () => {
  it('trims and collapses inner spaces, keeping the case', () => {
    expect(armouryName('  Sidesword  +   Rotella ')).toBe('Sidesword + Rotella');
  });
});

describe('armouryKey', () => {
  it('trims, collapses inner spaces and lowers the case', () => {
    expect(armouryKey('  Sidesword  +   Rotella ')).toBe('sidesword + rotella');
    expect(armouryKey('Long\tsword')).toBe('long sword');
  });
});

describe('armouryRefusal', () => {
  const fits: ArmouryWeapon[] = [
    { name: 'Longsword', count: 4 },
    { name: 'Sidesword + rotella', count: 2 },
  ];
  const many = (n: number): ArmouryWeapon[] =>
    Array.from({ length: n }, (_, i) => ({ name: `Weapon ${i + 1}`, count: 1 }));

  it('takes a list that fits, at its limits too', () => {
    expect(armouryRefusal(fits)).toBeNull();
    expect(armouryRefusal(many(ARMOURY_TYPES_MAX))).toBeNull();
    expect(armouryRefusal([{ name: 'x'.repeat(ARMOURY_NAME_MAX), count: 1 }])).toBeNull();
    expect(armouryRefusal([{ name: 'Rapier', count: ARMOURY_COUNT_MAX }])).toBeNull();
  });

  it('refuses an Armoury with no weapon', () => {
    expect(armouryRefusal([])).toEqual({ code: 'armoury_empty', index: 0 });
  });

  it('refuses a 21st type at its index', () => {
    expect(armouryRefusal(many(ARMOURY_TYPES_MAX + 1))).toEqual({
      code: 'armoury_too_many_types',
      index: 20,
    });
  });

  it('refuses an empty name and a name of 61 characters', () => {
    expect(armouryRefusal([...fits, { name: '  ', count: 1 }])).toEqual({
      code: 'armoury_name',
      index: 2,
    });
    expect(armouryRefusal([{ name: 'x'.repeat(ARMOURY_NAME_MAX + 1), count: 1 }])).toEqual({
      code: 'armoury_name',
      index: 0,
    });
  });

  it('refuses a count of 0, of 100 and of 1.5', () => {
    for (const count of [0, 100, 1.5]) {
      expect(armouryRefusal([{ name: 'Rapier', count }]), `count ${count}`).toEqual({
        code: 'armoury_count',
        index: 0,
      });
    }
  });

  it('refuses a second name that is the first one by case and spaces', () => {
    expect(
      armouryRefusal([
        { name: 'Rapier', count: 2 },
        { name: 'rapier ', count: 1 },
      ]),
    ).toEqual({ code: 'armoury_duplicate', index: 1 });
  });
});
