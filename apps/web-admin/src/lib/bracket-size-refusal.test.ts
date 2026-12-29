import { describe, expect, it } from 'vitest';
import type { ApiFailure } from '@myclash/api-client';
import { createTranslator, getMessages } from '@myclash/i18n';
import { bracketSizeRefusal } from './bracket-size-refusal';

/**
 * Generate refuses a bracket bigger than the field (ruling 1373): a qualify count above the
 * entrants still in, and a bracket size where two byes would meet. The API's sentence is English;
 * the screens say it by its code, with the 400's own numbers (Call 9).
 */
const refused = (
  status: number,
  code: string,
  details: Record<string, unknown> | null,
): ApiFailure => ({
  kind: 'http',
  status,
  detail: 'An English sentence from the API.',
  code,
  details,
  validationErrors: null,
});

const en = createTranslator(getMessages('en'));
const fr = createTranslator(getMessages('fr'));

const ABOVE = { entrantsIn: 6, qualifyCount: 8 };
const BYES = { bracketSize: 16, fighterCount: 6, largestSize: 8 };

describe('bracketSizeRefusal', () => {
  it('a qualify count above the entrants still in: the sentence with both numbers', () => {
    expect(bracketSizeRefusal(refused(400, 'bracket_above_entrants', ABOVE), en)).toBe(
      'Only 6 are still in: a bracket cannot qualify 8. Lower the qualify count, or leave it on ' +
        'Auto and pick a bracket size: the places above 6 are then byes.',
    );
    expect(bracketSizeRefusal(refused(400, 'bracket_above_entrants', ABOVE), fr)).toBe(
      "Seulement 6 encore en lice : impossible d'en qualifier 8. Baissez le nombre de " +
        'qualifiés, ou laissez-le sur Auto et choisissez une taille de tableau : les places ' +
        'au-delà de 6 sont alors des exempts.',
    );
  });

  it('a size where two byes meet: the sentence with the size, the field and the largest size', () => {
    expect(bracketSizeRefusal(refused(400, 'bracket_byes_meet', BYES), en)).toBe(
      'A bracket of 16 for 6 has a first-round bout between two byes, and the bout after it ' +
        'would wait for ever. Pick a bracket size of 8 or less.',
    );
    expect(bracketSizeRefusal(refused(400, 'bracket_byes_meet', BYES), fr)).toBe(
      'Un tableau de 16 pour 6 a un combat du premier tour entre deux exempts, et le combat ' +
        'suivant attendrait sans fin. Choisissez une taille de tableau de 8 ou moins.',
    );
  });

  it.each([
    [
      'bracket_double_not_full',
      { bracketSize: 16, fighterCount: 12 },
      'Double elimination has no byes: a bracket of 16 needs 16 entrants or more, and 12 are in. Pick a smaller bracket size.',
      'La double élimination n’a pas d’exempts : un tableau de 16 demande au moins 16 participants, et il y en a 12. Choisissez un tableau plus petit.',
    ],
    [
      'bracket_second_chance_small',
      { least: 8, field: 4 },
      'A second chance for bronze needs 8 entrants or more in it, and it has 4. Let more entrants into it, or have it lead to gold.',
      'Une seconde chance pour le bronze demande au moins 8 participants, et elle en a 4. Ouvrez-la à plus de participants, ou faites-la mener à l’or.',
    ],
    [
      'bracket_too_big',
      { bracketSize: 256, largestSize: 128 },
      'A bracket of 256 is too big: 128 is the largest.',
      'Un tableau de 256 est trop grand : le maximum est de 128.',
    ],
  ])('%s: what the generator cannot build, in both languages', (code, numbers, inEn, inFr) => {
    expect(bracketSizeRefusal(refused(400, code, numbers), en)).toBe(inEn);
    expect(bracketSizeRefusal(refused(400, code, numbers), fr)).toBe(inFr);
  });

  it('fewer than two to seat: the sentence with the count, for Fighters and teams alike', () => {
    const one = refused(400, 'bracket_needs_two', { fighterCount: 1 });
    expect(bracketSizeRefusal(one, en)).toBe('A bracket needs at least 2 entrants. Still in: 1.');
    expect(bracketSizeRefusal(one, fr)).toBe(
      'Un tableau demande au moins 2 participants. Encore en lice : 1.',
    );
  });

  it('a size below the entrants: the sentence with the size and the count', () => {
    const below = refused(400, 'bracket_below_entrants', { bracketSize: 8, fighterCount: 16 });
    expect(bracketSizeRefusal(below, en)).toBe(
      'A bracket of 8 cannot hold 16 entrants. Pick a bigger bracket size, or a qualify count of 8 or less.',
    );
    expect(bracketSizeRefusal(below, fr)).toBe(
      'Un tableau de 8 ne peut pas accueillir 16 participants. Choisissez un tableau plus grand, ou 8 qualifiés au plus.',
    );
  });

  it('a 400 missing a number, or with one that is not whole, leaves the API its own sentence', () => {
    expect(
      bracketSizeRefusal(refused(400, 'bracket_above_entrants', { entrantsIn: 6 }), en),
    ).toBeNull();
    expect(
      bracketSizeRefusal(refused(400, 'bracket_byes_meet', { ...BYES, largestSize: 8.5 }), en),
    ).toBeNull();
    expect(bracketSizeRefusal(refused(400, 'bracket_byes_meet', null), en)).toBeNull();
  });

  it('another code, a 409 with the code, or no answer at all: null', () => {
    expect(bracketSizeRefusal(refused(400, 'database_refused', ABOVE), en)).toBeNull();
    expect(bracketSizeRefusal(refused(409, 'bracket_above_entrants', ABOVE), en)).toBeNull();
    expect(bracketSizeRefusal({ kind: 'network' }, en)).toBeNull();
  });
});
