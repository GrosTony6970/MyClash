import { messages } from '@myclash/i18n/admin';
import { createTranslator } from '@myclash/i18n/runtime';
import { describe, expect, it } from 'vitest';

import type { ApiFailure } from './request';

import { failureMessage } from './failure-message';

const en = createTranslator(messages.en);
const fr = createTranslator(messages.fr);

/** A 409 as the API answers it: its English sentence and its code (`registration-forfeits.ts`). */
function answered409(code: string, detail: string): ApiFailure {
  return { kind: 'http', status: 409, detail, code, details: null, validationErrors: null };
}

const IN_FORFEIT = answered409(
  'registration_in_forfeit',
  'This fighter is named in a forfeit in this tournament, which stays in the results. Withdraw them instead, if they are not out already.',
);
const HAS_BOUTS = answered409(
  'registration_has_bouts',
  'This fighter has bouts in this tournament. Use "Unassign from" the tournament in the participant list, which deletes the unplayed bouts, or withdraw the fighter.',
);

/**
 * The two refusals of a Fighter's delete (ruling 1051).
 *
 * Camille, a French organiser, uses "Retirer de" on Anna, whom a forfeit names. The delete window
 * listed Anna under "not deleted" with the API's English sentence.
 */
describe('the refusals of a Fighter’s delete', () => {
  it('say the forfeit in the reader’s language, over the screen’s sentence', () => {
    expect(failureMessage(IN_FORFEIT, fr, 'Suppression refusée')).toBe(
      'Ce combattant est nommé dans un forfait, qui reste dans les résultats. Utilisez plutôt « Retirer » dans l’onglet du tournoi, s’il n’est pas déjà retiré ou disqualifié.',
    );
    expect(failureMessage(IN_FORFEIT, en)).toBe(
      'This fighter is named in a forfeit, which stays in the results. Use “Withdraw” on the tournament’s tab instead, if they are not out already.',
    );
  });

  it('say the bouts in the reader’s language, over the screen’s sentence', () => {
    expect(failureMessage(HAS_BOUTS, fr, 'Suppression refusée')).toBe(
      'Ce combattant a des combats. Utilisez « Retirer de » dans la liste, qui supprime les combats non joués, ou retirez le combattant.',
    );
    expect(failureMessage(HAS_BOUTS, en)).toBe(
      'This fighter has bouts. Use “Unassign from” in the list, which deletes the unplayed bouts, or withdraw the fighter.',
    );
  });
});
