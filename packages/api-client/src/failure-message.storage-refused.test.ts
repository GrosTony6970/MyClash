import { messages } from '@myclash/i18n/admin';
import { createTranslator } from '@myclash/i18n/runtime';
import { STORAGE_REFUSED_CODE } from '@myclash/types/storage-refused';
import { describe, expect, it } from 'vitest';

import type { ApiFailure } from './request';

import { failureMessage } from './failure-message';

const en = createTranslator(messages.en);
const fr = createTranslator(messages.fr);

// The API's fixed sentence (`apps/api/src/common/storage-answer.ts`): not the catalogue's, so
// the English assertion cannot pass on `detail`.
const API_WORDS = 'The file store refused this file.';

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
 * The file store's refusal of an uploaded file.
 *
 * A French organiser uploads a club logo the store will not take. The page said the store's own
 * English ("mime type image/gif is not supported").
 */
describe('the file store refusal', () => {
  it('is said in the reader’s language, by its code', () => {
    expect(failureMessage(answered400('storage_refused'), fr)).toBe(
      'Le stockage des fichiers a refusé ce fichier. Essayez un autre fichier.',
    );
    expect(failureMessage(answered400('storage_refused'), en)).toBe(
      'The file store refused this file. Try another file.',
    );
  });

  it('is said over the sentence of the screen', () => {
    expect(failureMessage(answered400('storage_refused'), fr, 'Échec du téléversement')).toBe(
      fr('common.apiFailure.storageRefused'),
    );
  });

  // The branch compares a literal (the repo's pattern for its siblings); the owner is
  // `@myclash/types`. A change on either side turns this red.
  it('fires on the code the API sends, which types owns', () => {
    expect(failureMessage(answered400(STORAGE_REFUSED_CODE), en)).toBe(
      en('common.apiFailure.storageRefused'),
    );
  });
});
