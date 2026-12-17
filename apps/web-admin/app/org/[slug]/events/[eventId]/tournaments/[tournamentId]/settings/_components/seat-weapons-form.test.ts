import { describe, expect, it } from 'vitest';
import { pickerCountOf, saveBodyOf } from './seat-weapons-form';
import { formOf } from './team-rules-form';

/**
 * The "Weapon per seat" block's two pure rules (slice 7c; Calls 69, 74): how many pickers it shows,
 * and what the tab's one Save sends.
 */
const SERIES_OF_4 = {
  pool: { count: 3, fightAll: true },
  bracket: { count: 4, fightAll: true },
  finals: { count: 3, fightAll: true },
};

describe('pickerCountOf (Call 74)', () => {
  /** The labels picked now and stored equal: the tab as read. */
  const asRead = (defaultSize: number | null, list: (string | null)[] = []) => ({
    defaultSize,
    list,
    saved: list,
  });

  it('default size 3 and a stored list of 3: 3 pickers', () => {
    expect(pickerCountOf(asRead(3, ['Longsword', null, 'Sabre']), null, 0)).toBe(3);
  });

  it('default size 2 and a stored list of 3: 3, the list is never cut', () => {
    expect(pickerCountOf(asRead(2, ['Longsword', 'Rapier', 'Sabre']), null, 0)).toBe(3);
  });

  it('number 3 picked back to None: the stored length still counts (review C2 I1)', () => {
    const seats = {
      defaultSize: 2,
      list: ['Longsword', 'Rapier'],
      saved: ['Longsword', 'Rapier', 'Sabre'],
    };
    expect(pickerCountOf(seats, null, 0)).toBe(3);
  });

  it('default size 3 and a series of 4 duels in the bracket: 4', () => {
    expect(pickerCountOf(asRead(3), SERIES_OF_4, 0)).toBe(4);
  });

  it('no default size, no list, no series: 1 once the block is open', () => {
    expect(pickerCountOf(asRead(null), null, 0)).toBe(1);
  });

  it('"Add a number" asks for one more, and never past 10', () => {
    expect(pickerCountOf(asRead(8), null, 9)).toBe(9);
    expect(pickerCountOf(asRead(8), null, 11)).toBe(10);
    // A number asked for below what the rest needs changes nothing.
    expect(pickerCountOf(asRead(3), SERIES_OF_4, 2)).toBe(4);
  });
});

describe('saveBodyOf (Call 69): the body carries what moved', () => {
  const CAP = { kind: 'team_rating_total', max: 4500, unratedAs: 1200 } as const;
  const stored = { form: formOf([CAP]), seats: [], armoury: null };
  const rulesMoved = formOf([{ ...CAP, max: 4000 }]);

  it("Marc's trap: the seats alone moved, the rules are not sent again", () => {
    expect(saveBodyOf({ ...stored, seats: [null, 'Rapier'] }, stored, false)).toEqual({
      seatWeapons: [null, 'Rapier'],
    });
  });

  it('the rules alone moved: the rules alone', () => {
    expect(saveBodyOf({ ...stored, form: rulesMoved }, stored, false)).toEqual({
      teamRules: [{ ...CAP, max: 4000 }],
    });
  });

  it('both moved: both', () => {
    expect(saveBodyOf({ ...stored, form: rulesMoved, seats: ['Sabre'] }, stored, false)).toEqual({
      teamRules: [{ ...CAP, max: 4000 }],
      seatWeapons: ['Sabre'],
    });
  });

  it('the Armoury alone moved: the Armoury alone, as the list a Save sends', () => {
    const armoury = [{ name: ' Rapier ', count: '2' }];
    expect(saveBodyOf({ ...stored, armoury }, stored, false)).toEqual({
      armoury: [{ name: 'Rapier', count: 2 }],
    });
    expect(saveBodyOf(stored, { ...stored, armoury }, false)).toEqual({ armoury: null });
  });

  it('nothing moved: the rules, as before 7c', () => {
    expect(saveBodyOf(stored, stored, false)).toEqual({ teamRules: [CAP] });
  });

  it('stored rules that cannot be read count as moved: a seats change sends both', () => {
    const empty = { form: formOf(null), seats: [], armoury: null };
    expect(saveBodyOf({ ...empty, seats: ['Rapier'] }, empty, true)).toEqual({
      teamRules: [],
      seatWeapons: ['Rapier'],
    });
  });
});
