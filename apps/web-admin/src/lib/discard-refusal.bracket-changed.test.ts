import { describe, expect, it } from 'vitest';
import type { ApiFailure } from '@myclash/api-client';
import { createTranslator, getMessages } from '@myclash/i18n';
import { applyFailureMessage } from './discard-refusal';

/**
 * A draft that generates the bracket and wrote nothing (ruling 1087): another write of the Tournament came
 * first, or the bracket exists already. The assistant's Apply says it in the reader's language, by its
 * code, and that the bracket is as it was.
 */
const refused = (code: string): ApiFailure => ({
  kind: 'http',
  status: 409,
  detail: 'An English sentence from the API.',
  code,
  details: null,
  validationErrors: null,
});

describe('a Generate Bracket draft that wrote nothing', () => {
  it.each([
    [
      'en',
      'bracket_changed_meanwhile',
      'Somebody else was changing this tournament while this draft was applied, so its bracket was not changed. Look at the Bracket page, then ask for a new draft.',
    ],
    [
      'fr',
      'bracket_changed_meanwhile',
      "Quelqu'un d'autre modifiait ce tournoi pendant l'application de ce brouillon : son tableau n'a pas été modifié. Regardez la page du tableau, puis demandez un nouveau brouillon.",
    ],
    ['en', 'bracket_exists', 'This tournament already has its bracket, and it was not changed.'],
    ['fr', 'bracket_exists', "Ce tournoi a déjà son tableau : il n'a pas été modifié."],
  ] as const)('is said in the reader’s language (%s, %s)', (locale, code, words) => {
    const t = createTranslator(getMessages(locale));
    expect(applyFailureMessage(refused(code), t, 'fallback')).toBe(words);
  });
});
