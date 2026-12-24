import { describe, expect, it } from 'vitest';
import type { ApiFailure } from '@myclash/api-client';
import { createTranslator, getMessages } from '@myclash/i18n';
import { applyFailureMessage } from './discard-refusal';

/**
 * A draft of a phase that the Tournament's format does not run (`phase_not_in_format`, S3): the
 * assistant's Apply said the API's English sentence to a French organiser. It says the words that the
 * phase's own page says.
 */
const refused = (details: Record<string, unknown>): ApiFailure => ({
  kind: 'http',
  status: 409,
  detail: 'An English sentence from the API.',
  code: 'CONFLICT',
  details: { reason: 'phase_not_in_format', ...details },
  validationErrors: null,
});
const en = createTranslator(getMessages('en'));
const fr = createTranslator(getMessages('fr'));

describe('a draft of a phase that is not in the format', () => {
  it.each([
    [
      'double_elim',
      "This tournament's format has no double elimination bracket. Add it to the format first.",
      "Le format de ce tournoi n'a pas de tableau à élimination double. Ajoutez-le d'abord au format.",
    ],
    [
      'pool',
      "This tournament's format has no Pools. Add them to the format first.",
      "Le format de ce tournoi n'a pas de poules. Ajoutez-les d'abord au format.",
    ],
  ])('%s: said in the reader’s language', (phase, english, french) => {
    expect(applyFailureMessage(refused({ phase }), en, 'fallback')).toBe(english);
    expect(applyFailureMessage(refused({ phase }), fr, 'fallback')).toBe(french);
  });

  // The database's own refusal, of a format changed meanwhile, names no phase.
  it('no phase named: the API’s own sentence stays', () => {
    expect(applyFailureMessage(refused({}), fr, 'fallback')).toBe(
      'An English sentence from the API.',
    );
  });
});
