import { messages } from '@myclash/i18n/admin';
import { createTranslator } from '@myclash/i18n/runtime';
import { AI_BUDGET_EXCEEDED_CODE } from '@myclash/types/ai-budget-exceeded';
import { describe, expect, it } from 'vitest';

import type { ApiFailure } from './request';

import { failureMessage } from './failure-message';

const en = createTranslator(messages.en);
const fr = createTranslator(messages.fr);

// Not the catalogue's words, so a sentence that passes cannot have come from `detail`.
const API_WORDS = 'API words for the refusal.';

/** A 402 that keeps its words, its code and its limit, as `apiRequest` reads it. */
function refused402(code: string, limit: unknown): ApiFailure {
  return {
    kind: 'http',
    status: 402,
    detail: API_WORDS,
    code,
    details: { limit },
    validationErrors: null,
  };
}

/**
 * A refusal by an AI spending limit (rulings 1165, 1172, 1173).
 *
 * Léa's Event has a €2.00 AI cap and €1.98 spent. Her question would cost about €0.05, so it is
 * refused. Her French screen used to say the API's English; it names the limit she can raise.
 */
describe('the AI spending refusal (rulings 1172, 1173)', () => {
  it.each([
    [
      'key',
      'Cet appel dépasserait le budget IA de votre clé.',
      "This call would go over your key's AI budget.",
    ],
    [
      'organization',
      "Cet appel dépasserait le budget IA de l'organisation.",
      "This call would go over the organisation's AI budget.",
    ],
    [
      'platform',
      'Cet appel dépasserait le budget IA de la plateforme.',
      "This call would go over the platform's AI budget.",
    ],
    [
      'event',
      'Cet appel dépasserait le plafond IA de cet événement.',
      "This call would go over this Event's AI cap.",
    ],
  ])('says the %s limit in the reader’s language', (limit, french, english) => {
    expect(failureMessage(refused402('ai_budget_exceeded', limit), fr)).toBe(french);
    expect(failureMessage(refused402('ai_budget_exceeded', limit), en)).toBe(english);
  });

  it('is said over the sentence of the screen', () => {
    expect(failureMessage(refused402('ai_budget_exceeded', 'event'), fr, 'Échec')).toBe(
      fr('common.apiFailure.aiBudgetExceeded.event'),
    );
  });

  // The branch compares a literal (the repo's pattern for its siblings); the owner is
  // `@myclash/types`. A change on either side turns this red.
  it('fires on the code the API sends, which types owns', () => {
    expect(failureMessage(refused402(AI_BUDGET_EXCEEDED_CODE, 'key'), en)).toBe(
      "This call would go over your key's AI budget.",
    );
  });

  it('keeps the API’s words for a limit this client does not know', () => {
    expect(failureMessage(refused402('ai_budget_exceeded', 'galaxy'), fr)).toBe(API_WORDS);
  });
});
