/**
 * Ruling 1373's one owner: Generate refuses a qualify count above the entrants still in, and a
 * legacy size so big that two byes meet in the first round (Calls 5, 6, 9). The order: fewer than
 * 2, then the qualify count, then the bye bound. The bound is proved against the real generator.
 */
import { BadRequestException } from '@nestjs/common';
import { singleElimBracket } from '@myclash/rules/scheduling';
import { describe, expect, it } from 'vitest';
import { buildBracketShape, refuseBracketAboveEntrants } from './bracket-shape';

type Input = Parameters<typeof refuseBracketAboveEntrants>[0];

/** The 400's whole body, or null when the check passes. */
function refusalOf(input: Input, entrantsIn: number, noun: 'teams' | 'fighters' = 'fighters') {
  try {
    refuseBracketAboveEntrants(input, entrantsIn, noun);
    return null;
  } catch (error) {
    expect(error).toBeInstanceOf(BadRequestException);
    const refused = error as BadRequestException;
    expect(refused.getStatus()).toBe(400);
    return refused.getResponse() as Record<string, unknown>;
  }
}

const ABOVE_8_OF_6 =
  'Only 6 are still in: a bracket cannot qualify 8. Lower the qualify count, or leave it on Auto ' +
  'and pick a bracket size: the places above 6 are then byes.';

describe('a bracket the generator cannot build', () => {
  it.each([
    [
      'a second chance for bronze, too few in it',
      4,
      { phaseType: 'double_elim', secondChanceTarget: 'bronze', bronzeMatch: false },
      { code: 'bracket_second_chance_small', least: 8, field: 4 },
    ],
    [
      'double elimination with places left empty',
      12,
      { phaseType: 'double_elim', bracketSize: 16 },
      { code: 'bracket_double_not_full', bracketSize: 16, fighterCount: 12 },
    ],
    [
      'a bracket of 256',
      200,
      { phaseType: 'single_elim', bracketSize: 256 },
      { code: 'bracket_too_big', bracketSize: 256, largestSize: 128 },
    ],
  ])('%s: a code and its numbers, for the screens', (_what, field, dto, body) => {
    let refused: unknown;
    try {
      buildBracketShape(field, dto as never);
    } catch (error) {
      refused = error;
    }
    expect(refused).toBeInstanceOf(BadRequestException);
    expect((refused as BadRequestException).getResponse()).toMatchObject(body);
  });
});

describe('a qualify count above the entrants still in', () => {
  it('qualify 8, six in: refused, with both numbers', () => {
    expect(refusalOf({ qualifyCount: 8 }, 6)).toEqual({
      code: 'bracket_above_entrants',
      message: ABOVE_8_OF_6,
      entrantsIn: 6,
      qualifyCount: 8,
    });
  });

  it('qualify 6, six in: passes', () => {
    expect(refusalOf({ qualifyCount: 6 }, 6)).toBeNull();
  });

  it('double elimination, qualify 8, six in: refused the same way', () => {
    expect(refusalOf({ phaseType: 'double_elim', qualifyCount: 8 }, 6)).toEqual({
      code: 'bracket_above_entrants',
      message: ABOVE_8_OF_6,
      entrantsIn: 6,
      qualifyCount: 8,
    });
  });

  it('a team Tournament: the same sentence', () => {
    expect(refusalOf({ qualifyCount: 4 }, 3, 'teams')).toMatchObject({
      code: 'bracket_above_entrants',
      entrantsIn: 3,
      qualifyCount: 4,
    });
  });
});

describe('a legacy size where two byes meet', () => {
  it('Auto, size 8, three in: refused, the largest size 4', () => {
    expect(refusalOf({ bracketSize: 8 }, 3)).toEqual({
      code: 'bracket_byes_meet',
      message:
        'A bracket of 8 for 3 has a first-round bout between two byes, and the bout after it ' +
        'would wait for ever. Pick a bracket size of 4 or less.',
      bracketSize: 8,
      fighterCount: 3,
      largestSize: 4,
    });
  });

  it('Auto, size 8, four in: passes', () => {
    expect(refusalOf({ bracketSize: 8 }, 4)).toBeNull();
  });

  it('qualify 3, size 8, six in: the qualify count is the field', () => {
    expect(refusalOf({ qualifyCount: 3, bracketSize: 8 }, 6)).toMatchObject({
      code: 'bracket_byes_meet',
      bracketSize: 8,
      fighterCount: 3,
      largestSize: 4,
    });
  });

  it('double elimination with a size: not here (the builder refuses a size above the count)', () => {
    expect(refusalOf({ phaseType: 'double_elim', bracketSize: 16 }, 3)).toBeNull();
  });
});

describe('the order (Call 6)', () => {
  it('Auto, size 8, one in: "Need at least 2", not the bye sentence', () => {
    expect(refusalOf({ bracketSize: 8 }, 1)).toEqual({
      code: 'bracket_needs_two',
      message: 'Need at least 2 fighters to generate a bracket',
      fighterCount: 1,
    });
  });

  it.each([2, 8, 128])('Auto, none in, size %i: "Need at least 2"', (bracketSize) => {
    expect(refusalOf({ bracketSize }, 0, 'teams')).toMatchObject({
      message: 'Need at least 2 teams to generate a bracket',
    });
  });

  it('Auto, size 12, five in: not here (the builder says "must be a power of 2")', () => {
    expect(refusalOf({ bracketSize: 12 }, 5)).toBeNull();
  });

  it('qualify 4, no size, one in: the qualify count first', () => {
    expect(refusalOf({ qualifyCount: 4 }, 1)).toMatchObject({
      code: 'bracket_above_entrants',
      entrantsIn: 1,
      qualifyCount: 4,
    });
  });
});

/** Whether the generator's first round holds a bout between two byes. */
const byesMeet = (count: number, size: number) =>
  singleElimBracket(count, { bracketSize: size }).slots.some(
    (slot) => slot.round === 1 && slot.sourceAType === 'bye' && slot.sourceBType === 'bye',
  );

describe('the bound against the generator (context 4)', () => {
  /** Every size 4…128 and every count 2…size: the check's verdict and the generator's. */
  const verdicts = [4, 8, 16, 32, 64, 128].flatMap((size) =>
    Array.from({ length: size - 1 }, (_, i) => {
      const count = i + 2;
      const refused = refusalOf({ bracketSize: size }, count)?.['code'] === 'bracket_byes_meet';
      return { size, count, refused, byesMeet: byesMeet(count, size) };
    }),
  );

  it('refused exactly when two byes meet', () => {
    expect(verdicts.filter((v) => v.refused !== v.byesMeet)).toEqual([]);
  });

  it('both verdicts occur: 2 + 6 + 14 + 30 + 62 brackets where byes meet', () => {
    expect(verdicts.filter((v) => v.byesMeet)).toHaveLength(114);
    expect(verdicts.filter((v) => !v.byesMeet).length).toBeGreaterThan(0);
  });
});
