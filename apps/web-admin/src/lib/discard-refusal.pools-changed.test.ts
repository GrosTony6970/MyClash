import { describe, expect, it } from 'vitest';
import type { ApiFailure } from '@myclash/api-client';
import { createTranslator, getMessages } from '@myclash/i18n';
import { applyFailureMessage } from './discard-refusal';

/**
 * A draft that generates the Pools and met another write of the Tournament (ruling 1083): the
 * assistant's Apply says it in the reader's language, by its code, and that the Pools are as they were.
 */
const MEANWHILE: ApiFailure = {
  kind: 'http',
  status: 409,
  detail: 'An English sentence from the API.',
  code: 'pools_changed_meanwhile',
  details: null,
  validationErrors: null,
};

describe('a Generate Pools draft refused because another write came first', () => {
  it.each([
    [
      'en',
      'Somebody else was changing this tournament while this draft was applied, so its pools were not changed. Look at the Pools page, then ask for a new draft.',
    ],
    [
      'fr',
      "Quelqu'un d'autre modifiait ce tournoi pendant l'application de ce brouillon : ses poules n'ont pas été modifiées. Regardez la page des poules, puis demandez un nouveau brouillon.",
    ],
  ] as const)('is said in the reader’s language (%s)', (locale, words) => {
    const t = createTranslator(getMessages(locale));
    expect(applyFailureMessage(MEANWHILE, t, 'fallback')).toBe(words);
  });
});
