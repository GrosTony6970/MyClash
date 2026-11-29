import { messages } from '@myclash/i18n/admin';
import { createTranslator } from '@myclash/i18n/runtime';
import { describe, expect, it } from 'vitest';

import type { ApiFailure } from './request';

import { failureMessage } from './failure-message';

const en = createTranslator(messages.en);
const fr = createTranslator(messages.fr);

// The API's fixed sentence (`apps/api/src/common/database-failed.ts`): not the catalogue's, so
// the English assertion cannot pass on `detail`.
const API_WORDS = 'The database refused this request.';

/** A 400 that keeps its words and its code, as `apiRequest` reads it. */
function answered400(code: string | null): ApiFailure {
  return {
    kind: 'http',
    status: 400,
    detail: API_WORDS,
    code,
    details: null,
    validationErrors: null,
  };
}

/**
 * The database's refusal of a request's data (rulings 1145, 1147).
 *
 * A French organiser saves a Pool whose name another Pool already has. The database refuses the
 * row, and the page said "duplicate key value violates unique constraint …", in English.
 */
describe('the database refusal (rulings 1145, 1147)', () => {
  it('is said in the reader’s language, by its code', () => {
    expect(failureMessage(answered400('database_refused'), fr)).toBe(
      'La base de données a refusé cette demande. Rechargez la page, puis réessayez.',
    );
    expect(failureMessage(answered400('database_refused'), en)).toBe(
      'The database refused this request. Reload the page, then try again.',
    );
  });

  it('is said over the sentence of the screen', () => {
    expect(failureMessage(answered400('database_refused'), fr, 'Échec de l’enregistrement')).toBe(
      fr('common.apiFailure.databaseRefused'),
    );
  });

  it('a 400 with another code keeps the API’s words', () => {
    expect(failureMessage(answered400('BAD_REQUEST'), fr)).toBe(API_WORDS);
  });
});
