import type { ApiFailure } from '@myclash/api-client';
import { createTranslator } from '@myclash/i18n/runtime';
import { messages } from '@myclash/i18n/staff';
import { ALREADY_VOIDED_CODE } from '@myclash/types/already-voided';
import { CLOCK_STATUS_REFUSED_CODE } from '@myclash/types/clock-status-refused';
import { ENTRY_ID_TAKEN_CODE } from '@myclash/types/entry-id-taken';
import {
  EXCHANGE_NOT_FOUND_CODE,
  PENALTY_NOT_FOUND_CODE,
  PROTEST_NOT_FOUND_CODE,
} from '@myclash/types/entry-not-found';
import { MATCH_ALREADY_CLOSED_CODE } from '@myclash/types/match-already-closed';
import { MATCH_HELD_BY_FORFEIT_CODE } from '@myclash/types/match-held-by-forfeit';
import { MATCH_NOT_FOUND_CODE } from '@myclash/types/match-not-found';
import { NO_PENALTY_RULESET_CODE } from '@myclash/types/no-penalty-ruleset';
import { NOT_A_SIDE_CODE } from '@myclash/types/not-a-side';
import { ORGANISER_ONLY_CODE } from '@myclash/types/organiser-only';
import { describe, expect, it } from 'vitest';

import { canSendAgain } from '../offline/can-send-again';
import { heldRowNotice } from './held-hit';
import { heldReason, knownRefusal, refusalMessage } from './refusal-copy';

/**
 * Every refusal the API gave a code for the pad's sake is said in the referee's language (rulings
 * 1148 and 1215). A French tablet read the API's English, and an id.
 */
const API_WORDS = 'English of the API';

const en = createTranslator(messages.en);
const fr = createTranslator(messages.fr);

const refusal = (status: number, code: string): ApiFailure => ({
  kind: 'http',
  status,
  code,
  detail: API_WORDS,
  details: null,
  validationErrors: null,
});

const ENTRY_GONE = [
  'This entry is not on the server any more. Reload the bout.',
  "Cette saisie n'est plus sur le serveur. Rechargez l'assaut.",
] as const;

describe('a call sent at once', () => {
  it.each([
    [
      400,
      MATCH_HELD_BY_FORFEIT_CODE,
      'A forfeit or a decision holds this bout. Re-open match cancels a decision. For a forfeit, ask an organiser. Then try again.',
      'Un forfait ou une décision tient cet assaut. Rouvrir l’assaut annule une décision. Pour un forfait, demandez à un organisateur. Puis réessayez.',
    ],
    [
      400,
      MATCH_ALREADY_CLOSED_CODE,
      'This bout is already over or voided. Reload the bout to see where it stands.',
      "Cet assaut est déjà terminé ou annulé. Rechargez l'assaut pour voir où il en est.",
    ],
    [
      400,
      CLOCK_STATUS_REFUSED_CODE,
      'The clock cannot do this now: it may have been moved from another device. Check the clock.',
      'Le chrono ne peut pas faire cela maintenant : il a peut-être été modifié sur un autre appareil. Vérifiez le chrono.',
    ],
    [
      400,
      ORGANISER_ONLY_CODE,
      'Only an organiser can do this. Ask one for help.',
      "Seul un organisateur peut le faire. Demandez-lui de l'aide.",
    ],
    [
      404,
      MATCH_NOT_FOUND_CODE,
      'The server does not find this bout. Go back to the list of bouts.',
      'Le serveur ne trouve pas cet assaut. Revenez à la liste des assauts.',
    ],
    [404, EXCHANGE_NOT_FOUND_CODE, ...ENTRY_GONE],
    [404, PENALTY_NOT_FOUND_CODE, ...ENTRY_GONE],
    [404, PROTEST_NOT_FOUND_CODE, ...ENTRY_GONE],
    [
      400,
      ALREADY_VOIDED_CODE,
      'This entry is already undone. Reload the bout.',
      "Cette saisie est déjà annulée. Rechargez l'assaut.",
    ],
    [
      400,
      NOT_A_SIDE_CODE,
      'This Fighter or team is not on this bout any more. Reload the bout.',
      "Ce combattant ou cette équipe n'est plus sur cet assaut. Rechargez l'assaut.",
    ],
    [
      400,
      'bout_completed',
      en('scoring.corrections.boutCompletedMeanwhile'),
      fr('scoring.corrections.boutCompletedMeanwhile'),
    ],
    [
      400,
      'round_awaits_advance',
      en('scoring.rounds.startNextRoundFirst'),
      fr('scoring.rounds.startNextRoundFirst'),
    ],
  ] as const)('%s %s is said in both languages', (status, code, english, french) => {
    const failure = refusal(status, code);

    expect(refusalMessage(failure, en, 'scoring.corrections.actionFailed')).toBe(english);
    expect(refusalMessage(failure, fr, 'scoring.corrections.actionFailed')).toBe(french);
    // The same words of an undo refused while nobody watched (ruling 364).
    expect(knownRefusal(failure, fr)).toBe(french);
  });

  // The shared owner says every field of a refused shape; `detail` is the first one alone.
  it('a refused shape names each field', () => {
    const failure: ApiFailure = {
      kind: 'http',
      status: 400,
      code: 'BAD_REQUEST',
      detail: 'a is wrong',
      details: null,
      validationErrors: ['a is wrong', 'b is wrong'],
    };

    expect(refusalMessage(failure, fr, 'scoring.corrections.actionFailed')).toBe(
      'a is wrong · b is wrong',
    );
  });
});

const EVERY_KIND = [
  'exchange',
  'penalty',
  'protest',
  'press',
  'round',
  'level',
  undefined,
] as const;

describe('an entry held in Review', () => {
  it.each([
    [
      MATCH_NOT_FOUND_CODE,
      'Held here, not lost: this bout does not exist on the server any more. Ask an organiser before you discard it.',
      "Conservée ici, pas perdue : cet assaut n'existe plus sur le serveur. Demandez à un organisateur avant de la supprimer.",
    ],
    [
      ENTRY_ID_TAKEN_CODE,
      'Held here, not lost: another entry on the server has its id. A retry cannot save it. Enter it again by hand, then discard it.',
      "Conservée ici, pas perdue : une autre saisie du serveur porte déjà son identifiant. Un nouvel essai ne peut pas l'enregistrer. Ressaisissez-la à la main, puis supprimez-la.",
    ],
    [
      NOT_A_SIDE_CODE,
      'Held here, not lost: the Fighter or the team it names is not on this bout any more. Retry if they are put back on it. Or, if it still counts, enter it again for the right side, then discard it.',
      "Conservée ici, pas perdue : le combattant ou l'équipe qu'elle désigne n'est plus sur cet assaut. Réessayez si ce côté revient sur l'assaut. Sinon, si elle compte encore, ressaisissez-la pour le bon côté, puis supprimez-la.",
    ],
    [
      NO_PENALTY_RULESET_CODE,
      'Held here, not lost: the server has no penalty rules for this bout. Ask an organiser to choose them, then retry.',
      "Conservée ici, pas perdue : le serveur n'a pas de règles de pénalité pour cet assaut. Demandez à un organisateur de les choisir, puis réessayez.",
    ],
  ])('%s is said in both languages, whatever the row is', (rejectedCode, english, french) => {
    for (const kind of EVERY_KIND) {
      const held = { rejectedReason: API_WORDS, rejectedCode, kind };
      expect(heldReason(held, en), `${kind}`).toBe(english);
      expect(heldReason(held, fr), `${kind}`).toBe(french);
    }
  });

  // The refusals of the round and level doors, which their rows had words for.
  it.each([
    ['round', 'bout_completed'],
    ['round', 'round_awaits_advance'],
    ['round', 'round_not_open'],
    ['round', 'round_not_waiting'],
    ['level', 'bout_completed'],
    ['level', 'round_awaits_advance'],
    ['level', 'round_not_open'],
  ] as const)('a %s row keeps its words for %s', (kind, rejectedCode) => {
    const held = { rejectedReason: API_WORDS, rejectedCode, kind };

    for (const t of [en, fr]) {
      expect(heldReason(held, t)).not.toBe(API_WORDS);
      expect(heldReason(held, t)).not.toMatch(/^\[?(scoring|pad)\./);
    }
    expect(heldReason(held, fr)).not.toBe(heldReason(held, en));
  });

  it('the bout’s screen says it too', () => {
    const held = {
      kind: 'penalty' as const,
      rejectedReason: API_WORDS,
      rejectedCode: NOT_A_SIDE_CODE,
    };
    expect(heldRowNotice(held, fr)).toContain("n'est plus sur cet assaut");
  });

  // A new send carries the same id.
  it('offers Discard alone: an id of another entry', () => {
    for (const kind of EVERY_KIND) {
      const held = { rejectedReason: API_WORDS, rejectedCode: ENTRY_ID_TAKEN_CODE, kind };
      expect(canSendAgain(held), `${kind}`).toBe(false);
    }
  });

  // The server's side can come back on the bout, as the one a bout waits for (`bout_side_missing`).
  it.each([MATCH_NOT_FOUND_CODE, NO_PENALTY_RULESET_CODE, NOT_A_SIDE_CODE, 'bout_side_missing'])(
    'keeps its Retry: %s',
    (rejectedCode) => {
      for (const kind of EVERY_KIND) {
        expect(canSendAgain({ rejectedReason: API_WORDS, rejectedCode, kind }), `${kind}`).toBe(
          true,
        );
      }
    },
  );
});
