import { describe, expect, it } from 'vitest';
import type { ApiFailure } from '@myclash/api-client';
import { createTranslator, getMessages } from '@myclash/i18n';
import { applyFailureMessage } from './discard-refusal';

/**
 * A draft that draws in a Tournament whose stored format cannot be read (`format_damaged`, ruling 84):
 * the assistant's Apply says where to repair it, in the reader's language, as the Pools page does.
 */
const refused: ApiFailure = {
  kind: 'http',
  status: 409,
  detail: 'An English sentence from the API.',
  code: 'format_damaged',
  details: { tournamentId: 't-1' },
  validationErrors: null,
};

describe('a draft refused because the format of the Tournament cannot be read', () => {
  it.each([
    ['en', "This tournament's format cannot be read. Repair it on its Format tab."],
    ['fr', 'Le format de ce tournoi est illisible. Réparez-le dans son onglet Format.'],
  ] as const)('is said in the reader’s language (%s)', (locale, words) => {
    const t = createTranslator(getMessages(locale));
    expect(applyFailureMessage(refused, t, 'fallback')).toBe(words);
  });
});
