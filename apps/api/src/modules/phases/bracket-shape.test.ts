import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { buildBracketShape } from './bracket-shape';

/** The refusal `buildBracketShape` throws: a 400 and its message. */
function refusal(run: () => unknown): { status: number; message: string } {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(BadRequestException);
    const refused = error as BadRequestException;
    return { status: refused.getStatus(), message: refused.message };
  }
  throw new Error('no refusal');
}

describe('buildBracketShape', () => {
  it('builds a single-elimination bracket by default, and a double one when asked', () => {
    const single = buildBracketShape(16, { bracketSize: 16 });
    expect(single.phaseType).toBe('single_elim');
    expect(single.bracket.bracketSize).toBe(16);
    const double = buildBracketShape(8, { phaseType: 'double_elim' });
    expect(double.phaseType).toBe('double_elim');
    expect(double.bracket.bracketSize).toBe(8);
  });

  it.each([
    [8, 12, 'bracketSize must be a power of 2 (got 12)'],
    // Not a power of two and too small: the size itself is wrong first.
    [16, 12, 'bracketSize must be a power of 2 (got 12)'],
  ])(
    'refuses %i fighters in a single bracket of %i with the builder’s words',
    (count, size, words) => {
      expect(refusal(() => buildBracketShape(count, { bracketSize: size }))).toEqual({
        status: 400,
        message: words,
      });
    },
  );

  // Claude reads the sentence out: no name of a variable in it. The screens say the code (EN, FR).
  it('refuses sixteen in a single bracket of eight, by its code and with both numbers', () => {
    let body: unknown;
    try {
      buildBracketShape(16, { bracketSize: 8 });
    } catch (error) {
      body = (error as BadRequestException).getResponse();
    }
    expect(body).toEqual({
      code: 'bracket_below_entrants',
      message: 'The bracket has 8 places for 16 entrants',
      bracketSize: 8,
      fighterCount: 16,
    });
  });

  it('eight in a double bracket of four is no such refusal: its play-ins seat them', () => {
    const double = buildBracketShape(8, { phaseType: 'double_elim', bracketSize: 4 });
    expect(double.bracket.bracketSize).toBe(4);
  });

  it('refuses a double bracket the builder cannot make, with its words', () => {
    const refused = refusal(() =>
      buildBracketShape(8, { phaseType: 'double_elim', bracketSize: 12 }),
    );
    expect(refused).toEqual({ status: 400, message: 'bracketSize must be a power of 2 (got 12)' });
  });
});
