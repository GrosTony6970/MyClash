import { BadRequestException } from '@nestjs/common';
import {
  BracketDoesNotFit,
  doubleElimBracket,
  singleElimBracket,
  type DoubleElimBracket,
  type SingleElimBracket,
} from '@myclash/rules/scheduling';
import { doubleElimOptionsFromDto, type DoubleElimOptionInput } from './double-elim-config';

/** What the builder reads of a Generate Bracket request: the type, the size, the podium. */
export interface BracketShapeInput extends DoubleElimOptionInput {
  phaseType?: 'single_elim' | 'double_elim';
  bracketSize?: number;
}

export type BracketShape =
  | { phaseType: 'double_elim'; bracket: DoubleElimBracket }
  | { phaseType: 'single_elim'; bracket: SingleElimBracket };

const isPowerOfTwo = (size: number) => size > 0 && (size & (size - 1)) === 0;

/**
 * Ruling 1373: the bracket Generate refuses before it builds, for `entrantsIn` entrants still in
 * (`countBracketEntrants`), in this order (Call 6). Fewer than 2 to seat. A qualify count above the
 * entrants still in, either type (the places above would wait for nobody). Then, single elimination
 * with an explicit size that is a power of two (another size keeps the builder's own refusal):
 * a size above 2 × the field. Why 2 ×: every first-round pair is (s, size + 1 − s) with s ≤ size / 2
 * (`buildSeedingOrder`), and a seed above the field is a bye; both sides are byes exactly when the
 * smaller seed is above the field, and such a seed exists exactly when the field is below size / 2.
 * The bout after two byes would wait for ever. Generate and Claude's bracket draft both ask it.
 */
export function refuseBracketAboveEntrants(
  input: BracketShapeInput & { qualifyCount?: number },
  entrantsIn: number,
  noun: 'teams' | 'fighters',
): void {
  const { qualifyCount, bracketSize } = input;
  const fighterCount = qualifyCount ?? entrantsIn;
  if (fighterCount < 2) {
    throw new BadRequestException({
      code: 'bracket_needs_two',
      message: `Need at least 2 ${noun} to generate a bracket`,
      fighterCount,
    });
  }
  if (qualifyCount !== undefined && qualifyCount > entrantsIn) {
    throw new BadRequestException({
      code: 'bracket_above_entrants',
      message:
        `Only ${entrantsIn} are still in: a bracket cannot qualify ${qualifyCount}. Lower the ` +
        'qualify count, or leave it on Auto and pick a bracket size: the places above ' +
        `${entrantsIn} are then byes.`,
      entrantsIn,
      qualifyCount,
    });
  }
  if (input.phaseType === 'double_elim' || bracketSize === undefined) return;
  if (!isPowerOfTwo(bracketSize) || bracketSize <= 2 * fighterCount) return;
  const largestSize = 2 ** Math.floor(Math.log2(2 * fighterCount));
  throw new BadRequestException({
    code: 'bracket_byes_meet',
    message:
      `A bracket of ${bracketSize} for ${fighterCount} has a first-round bout between two byes, ` +
      `and the bout after it would wait for ever. Pick a bracket size of ${largestSize} or less.`,
    bracketSize,
    fighterCount,
    largestSize,
  });
}

/**
 * The bracket of `qualifyCount` entrants that Generate Bracket builds, or a 400: a single-elimination
 * size below them (`bracket_below_entrants`), which the screens say in the reader's language, else the
 * builder's own words ("bracketSize must be a power of 2 (got 12)"). Generate Bracket builds with it,
 * and Claude's bracket draft asks it before it saves a draft that Apply would refuse. Any type
 * but `double_elim` is a single-elimination bracket, Generate Bracket's default.
 */
export function buildBracketShape(qualifyCount: number, dto: BracketShapeInput): BracketShape {
  const { phaseType, bracketSize } = dto;
  if (
    phaseType !== 'double_elim' &&
    bracketSize !== undefined &&
    isPowerOfTwo(bracketSize) &&
    bracketSize < qualifyCount
  ) {
    throw new BadRequestException({
      code: 'bracket_below_entrants',
      message: `The bracket has ${bracketSize} places for ${qualifyCount} entrants`,
      bracketSize,
      fighterCount: qualifyCount,
    });
  }
  const bracketOptions = dto.bracketSize !== undefined ? { bracketSize: dto.bracketSize } : {};
  try {
    if (dto.phaseType === 'double_elim') {
      // The podium options MUST reach the generator, not just config_json:
      // they are what emit (or omit) the reset and grand-final slots and what
      // size the losers bracket. Stamping a flag without passing it here left
      // the option enabled everywhere in the UI while the slot it controls
      // was never created.
      const bracket = doubleElimBracket(qualifyCount, {
        ...bracketOptions,
        ...doubleElimOptionsFromDto(dto),
      });
      return { phaseType: 'double_elim', bracket };
    }
    return { phaseType: 'single_elim', bracket: singleElimBracket(qualifyCount, bracketOptions) };
  } catch (error) {
    if (error instanceof BracketDoesNotFit) throw new BadRequestException(error.body());
    throw new BadRequestException(error instanceof Error ? error.message : 'Invalid bracket');
  }
}
