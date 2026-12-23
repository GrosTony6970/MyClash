import { describe, expect, it } from 'vitest';
import slots from '../../../../../packages/db/fixtures/generate-bracket-slots.json';
import { buildBracketShape, type BracketShapeInput } from './bracket-shape';
import { newSlots } from './generate-bracket-write';

/**
 * The slots that Generate Bracket sends (`p_slots` of 0351, ruling 1087). The fixture is the one that the
 * probe sends to the real function (`scripts/lib/generate-bracket-probe.mjs`), which reads every column
 * back: a key renamed here is red here, and one renamed in the SQL is red there. A slot sent under other
 * names was written with nobody to feed it, and the function answered `done`.
 */
const slotsFor = (fighters: number, dto: BracketShapeInput = {}) =>
  newSlots(buildBracketShape(fighters, dto));
const DOUBLE = { phaseType: 'double_elim' } as const;
const places = (list: ReturnType<typeof slotsFor>) => list.map((s) => `R${s.round}P${s.position}`);

describe('newSlots: the slots and bouts of a bracket', () => {
  it('three in a bracket of four: the bye has no bout, the bronze match is marked', () => {
    expect(slotsFor(3, { bracketSize: 4 })).toEqual(slots.threeInABracketOfFour);
  });

  it('five in a double elimination: a play-in, and a reset with no bout', () => {
    expect(slotsFor(5, { ...DOUBLE, grandFinalReset: true })).toEqual(
      slots.fiveInDoubleElimination,
    );
  });

  // The schedule places every bout before anything is fought, so each slot that is fought has one.
  it('eighteen: the two play-ins and every later slot have a bout, and one is the bronze match', () => {
    const list = slotsFor(18);

    expect(list).toHaveLength(18);
    expect(list.every((slot) => slot.bout)).toBe(true);
    expect(places(list.filter((slot) => slot.round === 0))).toEqual(['R0P1', 'R0P2']);
    expect(places(list.filter((slot) => slot.bronze))).toEqual(['R4P2']);
  });

  it('two: one bout and no bronze match', () => {
    expect(slotsFor(2).map(({ bout, bronze }) => ({ bout, bronze }))).toEqual([
      { bout: true, bronze: false },
    ]);
  });

  it('a double elimination without the reset: every slot has a bout', () => {
    const list = slotsFor(8, DOUBLE);
    expect(list.filter((slot) => !slot.bout)).toEqual([]);
  });

  // `loser_of` marks every place of a losers bracket: the bronze slot's id is single elimination's.
  it.each([
    ['for gold', { ...DOUBLE, secondChanceTarget: 'gold' }],
    [
      'for bronze, with its bronze match',
      { ...DOUBLE, secondChanceTarget: 'bronze', bronzeMatch: true },
    ],
  ] as const)('a double elimination %s marks no bronze slot', (_what, dto) => {
    const list = slotsFor(11, dto);

    expect(list.some((slot) => slot.sourceAType === 'loser_of')).toBe(true);
    expect(list.filter((slot) => slot.bronze)).toEqual([]);
  });
});
