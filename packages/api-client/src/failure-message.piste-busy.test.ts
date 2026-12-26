import { messages } from '@myclash/i18n';
import { createTranslator } from '@myclash/i18n/runtime';
import { PISTE_BUSY_CODE } from '@myclash/types';
import { describe, expect, it } from 'vitest';

import type { ApiFailure } from './request';

import { failureMessage } from './failure-message';

const en = createTranslator(messages.en);
const fr = createTranslator(messages.fr);
const refused: ApiFailure = {
  kind: 'http',
  status: 409,
  detail: 'Piste already busy: this bout overlaps another one.',
  code: PISTE_BUSY_CODE,
  details: { matchId: 'm-2', conflictingMatchId: 'm-1', liceId: 'l-1', count: 1 },
  validationErrors: null,
};

describe('a busy piste, on a screen that cannot name the two bouts', () => {
  it('is said in the reader’s language, with no id, over the sentence of the screen', () => {
    expect(failureMessage(refused, en, 'Could not save.')).toBe(
      'That piste is busy at that time: the match would overlap another one. Choose another time, or clear the piste first.',
    );
    expect(failureMessage(refused, fr)).toBe(
      'Cette lice est occupée à cette heure : le match en chevaucherait un autre. Choisissez une autre heure, ou libérez d’abord la lice.',
    );
  });
});
