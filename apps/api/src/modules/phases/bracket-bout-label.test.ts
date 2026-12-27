import { describe, expect, it } from 'vitest';
import { formatPhaseOf } from '@myclash/rules';
import { buildBracketShape, type BracketShapeInput } from './bracket-shape';
import { doubleElimConfigJson, singleElimConfigJson } from './double-elim-config';
import { bracketBoutLabel, type MedalRounds } from './bracket-bout-label';
import { newSlots } from './generate-bracket-write';

/**
 * Marie sets the Finals to best of 3 and 180 seconds. The gold bout was labelled "1", its place in the
 * round, so the engine read it as any bracket bout: one round, the bracket's time, the bracket's pay.
 * These read a bracket the generator made, never a label written by hand.
 */
const DOUBLE = { phaseType: 'double_elim' } as const;
const FOR_BRONZE = { ...DOUBLE, secondChanceTarget: 'bronze' } as const;

/** The bouts of a generated bracket that the engine fights under the Finals rules, by place. */
const medalBouts = (fighters: number, dto: BracketShapeInput = {}) =>
  newSlots(buildBracketShape(fighters, dto))
    .filter((slot) => formatPhaseOf(dto.phaseType ?? 'single_elim', slot.label) === 'finals')
    .map((slot) => `R${slot.round}P${slot.position} ${slot.label}`);

describe('the medal bouts of a generated bracket', () => {
  it.each([
    ['two Fighters: the one bout is the final', 2, {}, ['R1P1 F']],
    ['eight: the final and the bronze match', 8, {}, ['R3P1 F', 'R3P2 BRONZE']],
    ['eighteen, with a play-in', 18, {}, ['R4P1 F', 'R4P2 BRONZE']],
    ['a double elimination: the grand final', 8, DOUBLE, ['R8P1 F']],
    ['and its reset', 8, { ...DOUBLE, grandFinalReset: true }, ['R8P1 F', 'R9P1 F']],
    [
      'a losers bracket for bronze: the winners final, and its own last bout',
      8,
      { ...FOR_BRONZE, bronzeMatch: true },
      ['R3P1 F', 'R6P1 BRONZE'],
    ],
    [
      'the same with no bronze match: the winners final alone',
      8,
      { ...FOR_BRONZE, bronzeMatch: false },
      ['R3P1 F'],
    ],
  ] as const)('%s', (_what, fighters, dto, medals) => {
    expect(medalBouts(fighters, dto)).toEqual(medals);
  });

  it('every other bout holds its place in the round', () => {
    const others = newSlots(buildBracketShape(8, {})).filter((slot) => slot.round < 3);
    expect(others.map((slot) => slot.label)).toEqual(['1', '2', '3', '4', '1', '2']);
  });
});

// A bout made after its bracket (the reset of a grand final) is labelled from the stored settings.
it.each([
  ['single elimination', 12, {}],
  ['double elimination', 12, { ...DOUBLE, grandFinalReset: true }],
  ['double elimination for bronze', 12, { ...FOR_BRONZE, bronzeMatch: false }],
] as const)('%s: the stored settings say the same as the generator', (_what, fighters, dto) => {
  const shape = buildBracketShape(fighters, dto);
  const stored = (
    shape.phaseType === 'double_elim'
      ? doubleElimConfigJson(shape.bracket, 'snake')
      : singleElimConfigJson(shape.bracket, 'snake')
  ) as MedalRounds;
  for (const slot of newSlots(shape)) {
    expect(bracketBoutLabel(shape.phaseType, stored, slot)).toBe(slot.label);
  }
});
