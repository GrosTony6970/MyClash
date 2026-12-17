import { describe, expect, it } from 'vitest';
import { createTranslator, en, fr } from '@myclash/i18n';
import type { CallRoll, CallSeat } from '@myclash/types/armoury';
import {
  faceOf,
  fighterWords,
  initiativeRolls,
  initiativeWords,
  lastWeaponPress,
  weaponPressWords,
} from './call-rows';

/**
 * The words of a call's row (spec "An Armoury call"): Lyon A's number 3 has no name. The stock is
 * Longsword, Rapier, Sidesword: a weapon dice of 3 faces.
 */
const tEn = createTranslator(en);
const tFr = createTranslator(fr);
const STOCK = [
  { name: 'Longsword', count: 2 },
  { name: 'Rapier', count: 1 },
  { name: 'Sidesword', count: 2 },
];

const seat = (more: Partial<CallSeat> = {}): CallSeat => ({
  key: 'm1:lyon:3',
  matchId: 'm1',
  teamId: 'lyon',
  teamName: 'Lyon A',
  number: 3,
  memberName: null,
  order: 3,
  initiative: [],
  weapon: null,
  ...more,
});

let seq = 0;
const roll = (more: Partial<CallRoll>): CallRoll => ({
  seq: ++seq,
  matchId: 'm1',
  teamId: 'lyon',
  number: 3,
  kind: 'weapon',
  fixesSeq: null,
  face: null,
  faces: 3,
  weapon: null,
  typed: false,
  ...more,
});

describe('fighterWords', () => {
  it('a named member: "Anna (2)"; an unnamed seat: "Number 3" (Review Focus 2)', () => {
    expect(fighterWords(seat({ memberName: 'Anna', number: 2 }), tEn)).toBe('Anna (2)');
    expect(fighterWords(seat(), tEn)).toBe('Number 3');
    expect(fighterWords(seat(), tFr)).toBe('Numéro 3');
  });
});

describe('initiativeWords', () => {
  it('none: empty; one: "19"; a tie rolled again: "14 · again 11 · again 6"', () => {
    expect(initiativeWords(seat(), tEn)).toBe('');
    expect(initiativeWords(seat({ initiative: [19] }), tEn)).toBe('19');
    expect(initiativeWords(seat({ initiative: [14, 11, 6] }), tEn)).toBe('14 · again 11 · again 6');
    expect(initiativeWords(seat({ initiative: [14, 11] }), tFr)).toBe('14 · relance 11');
  });
});

describe('faceOf: a typed initiative face (call 6)', () => {
  it('1 to 20 is a face; 0, 21, 14.5, a blank and a word are none', () => {
    expect(['1', ' 14 ', '20'].map(faceOf)).toEqual([1, 14, 20]);
    expect(['0', '21', '14.5', '', '  ', 'x', '-3'].map(faceOf)).toEqual(Array(7).fill(null));
  });
});

describe('initiativeRolls (ruling 1423)', () => {
  it('her initiative rolls in order, each with its seq and its face through its latest fix', () => {
    const rolls = [
      roll({ seq: 1, kind: 'initiative', face: 14, faces: 20 }),
      roll({ seq: 2, kind: 'initiative', face: 9, faces: 20, number: 1 }),
      roll({ seq: 3, kind: 'initiative', face: 11, faces: 20 }),
      roll({ seq: 5, kind: 'initiative_fix', fixesSeq: 1, face: 18 }),
      roll({ seq: 4, kind: 'initiative_fix', fixesSeq: 1, face: 17 }),
      roll({ seq: 6, kind: 'weapon', face: 2 }),
    ];
    expect(initiativeRolls(rolls, seat())).toEqual([
      { seq: 1, face: 18 },
      { seq: 3, face: 11 },
    ]);
  });

  it('a fix of another Fighter’s roll is not hers', () => {
    const rolls = [
      roll({ seq: 1, kind: 'initiative', face: 14, faces: 20 }),
      roll({ seq: 2, kind: 'initiative_fix', fixesSeq: 1, face: 3, number: 1 }),
    ];
    expect(initiativeRolls(rolls, seat())).toEqual([{ seq: 1, face: 14 }]);
  });
});

describe('the last weapon press', () => {
  it('"Rapier: none left · again: Sidesword"', () => {
    const rolls = [roll({ face: 2 }), roll({ face: 3, weapon: 'Sidesword' })];
    expect(weaponPressWords(rolls, seat(), STOCK, tEn)).toBe(
      'Rapier: none left · again: Sidesword',
    );
    expect(weaponPressWords(rolls, seat(), STOCK, tFr)).toBe(
      'Rapier : plus aucune · relance : Sidesword',
    );
  });

  it('a press after an earlier one: only the last press’s faces', () => {
    const rolls = [
      roll({ face: 2 }),
      roll({ face: 1, weapon: 'Longsword' }),
      roll({ face: 3, weapon: 'Sidesword' }),
    ];
    expect(lastWeaponPress(rolls, seat()).map((r) => r.weapon)).toEqual(['Sidesword']);
  });

  it('another Fighter’s rows and the initiative rows are not hers', () => {
    const rolls = [
      roll({ kind: 'initiative', face: 14, faces: 20 }),
      roll({ number: 2, face: 2 }),
      roll({ face: 1, weapon: 'Longsword' }),
    ];
    expect(weaponPressWords(rolls, seat(), STOCK, tEn)).toBe('Longsword');
  });

  it('a weapon set by hand since: no faces (they name a weapon she no longer holds)', () => {
    const rolls = [roll({ face: 1, weapon: 'Longsword' }), roll({ kind: 'set', weapon: 'Rapier' })];
    expect(weaponPressWords(rolls, seat(), STOCK, tEn)).toBe('');
  });

  it('a stock of another size since: the face by its number', () => {
    const rolls = [roll({ face: 2, faces: 4 }), roll({ face: 1, faces: 4, weapon: 'Longsword' })];
    expect(weaponPressWords(rolls, seat(), STOCK, tEn)).toBe(
      'Face 2: none left · again: Longsword',
    );
  });
});
