import type { ApiFailure } from '@myclash/api-client';
import { createTranslator } from '@myclash/i18n/runtime';
import { messages } from '@myclash/i18n/staff';
import { DATABASE_REFUSED_CODE } from '@myclash/types/database-refused';
import { SEQUENCE_TAKEN_CODE } from '@myclash/types/sequence-taken';
import { describe, expect, it } from 'vitest';

import { canSendAgain } from '../offline/can-send-again';
import { heldRowNotice } from './held-hit';
import { heldReason, knownRefusal, refusalMessage } from './refusal-copy';

/**
 * The pad says a database refusal and a server fault in its own language (ruling 1148).
 *
 * The API answers a database refusal with one English sentence and a code, and every fault with
 * "Internal server error". A French referee read both.
 */
const API_WORDS = 'The database refused this request.';
const SCRUBBED = 'Internal server error';

const refusal = (status: number, code: string | null, detail: string | null): ApiFailure => ({
  kind: 'http',
  status,
  code,
  detail,
  details: null,
  validationErrors: null,
});
const REFUSED = refusal(400, DATABASE_REFUSED_CODE, API_WORDS);

const en = createTranslator(messages.en);
const fr = createTranslator(messages.fr);

describe('the refused-hits inbox', () => {
  it.each(['exchange', 'penalty', 'protest', 'press', 'round', 'level', undefined] as const)(
    'says a database refusal of a held %s row in the reader’s language',
    (kind) => {
      const held = { rejectedReason: API_WORDS, rejectedCode: DATABASE_REFUSED_CODE, kind };

      expect(heldReason(held, en)).toBe(
        "Held here, not lost: the server's database refused this entry. Retry. If it is refused again, ask an organiser before you discard it.",
      );
      expect(heldReason(held, fr)).toBe(
        'Conservée ici, pas perdue : la base de données du serveur a refusé cette saisie. Réessayez. Si elle est encore refusée, demandez à un organisateur avant de la supprimer.',
      );
    },
  );

  it.each(['exchange', 'penalty', 'protest', undefined] as const)(
    'says a taken number of a held %s row in the reader’s language',
    (kind) => {
      const held = { rejectedReason: 'English', rejectedCode: SEQUENCE_TAKEN_CODE, kind };

      expect(heldReason(held, en)).toBe(
        'Held here, not lost: another entry of this bout already has its number. Retry: the tablet reads the bout again and gives it a new number.',
      );
      expect(heldReason(held, fr)).toBe(
        "Conservée ici, pas perdue : une autre saisie de cet assaut porte déjà son numéro. Réessayez : la tablette relit l'assaut et lui donne un nouveau numéro.",
      );
    },
  );

  it.each([DATABASE_REFUSED_CODE, SEQUENCE_TAKEN_CODE])(
    'offers Retry, as its words say: %s',
    (rejectedCode) => {
      expect(canSendAgain({ rejectedReason: 'x', rejectedCode })).toBe(true);
    },
  );

  it('the bout’s screen says it too, with no English in French', () => {
    const held = {
      kind: 'press' as const,
      rejectedReason: API_WORDS,
      rejectedCode: DATABASE_REFUSED_CODE,
    };
    expect(heldRowNotice(held, fr)).toContain('la base de données du serveur a refusé');
    expect(heldRowNotice(held, fr)).not.toContain(API_WORDS);
  });
});

/** What each door sent at once says when it has nothing better: its own sentence. */
const DOORS = [
  ['the forfeit panel', 'scoring.forfeits.recordError'],
  ['the clock read', 'scoring.clock.loadFailed'],
  ['Reopen and Reset clock', 'scoring.clock.actionFailed'],
  ['Unlock', 'scoring.match.unlockFailed'],
  ['reset, swap, adjust, edit', 'scoring.corrections.actionFailed'],
  ['undo last entry', 'scoring.corrections.clearLastFailed'],
] as const;

describe.each(DOORS)('a door sent at once: %s', (_door, fallback) => {
  it.each([
    ['a scrubbed 500', refusal(500, 'INTERNAL_SERVER_ERROR', SCRUBBED)],
    ['a 502 with a problem body', refusal(502, 'HTTP_502', 'Bad Gateway')],
    ['a 504', refusal(504, 'INTERNAL_SERVER_ERROR', SCRUBBED)],
  ])('%s is the door’s own sentence, in French', (_what, failure) => {
    const said = refusalMessage(failure, fr, fallback);

    expect(said).toBe(fr(fallback));
    expect(said).not.toBe(en(fallback));
    expect(said).not.toContain(fallback);
  });

  it('a database refusal is the shared sentence, in both languages', () => {
    expect(refusalMessage(REFUSED, en, fallback)).toBe(
      'The database refused this request. Reload the page, then try again.',
    );
    expect(refusalMessage(REFUSED, fr, fallback)).toBe(
      'La base de données a refusé cette demande. Rechargez la page, puis réessayez.',
    );
  });

  it('a throttled request is the shared sentence, never the class name the API sends', () => {
    const throttled = refusal(429, 'HTTP_429', 'ThrottlerException: Too Many Requests');

    expect(refusalMessage(throttled, fr, fallback)).toBe(fr('common.apiFailure.tooManyRequests'));
  });
});

describe('what a fault does not change', () => {
  const FALLBACK = 'scoring.corrections.actionFailed';

  it('a 503 is still the dead network, and read-only mode still the maintenance', () => {
    expect(refusalMessage(refusal(503, null, null), fr, FALLBACK)).toBe(
      fr('scoring.corrections.offlineRefusal'),
    );
    expect(refusalMessage(refusal(503, 'read_only_mode', 'x'), fr, FALLBACK)).toBe(
      fr('scoring.corrections.maintenanceRefusal'),
    );
  });

  it('a 400 with no code of its own keeps the API’s words', () => {
    const words = 'Not a best-of match — end the match via the clock';
    expect(refusalMessage(refusal(400, 'BAD_REQUEST', words), fr, FALLBACK)).toBe(words);
  });

  it('an undo the database refused is said later in the pad’s words', () => {
    expect(knownRefusal(REFUSED, fr)).toBe(fr('common.apiFailure.databaseRefused'));
  });
});
