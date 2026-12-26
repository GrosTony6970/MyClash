import { describe, expect, it } from 'vitest';
import type { ApiFailure } from '@myclash/api-client';
import { createTranslator, getMessages } from '@myclash/i18n';
import { pisteBusyRefusal } from './piste-busy-refusal';

const en = createTranslator(getMessages('en'));
const fr = createTranslator(getMessages('fr'));
const names = {
  matches: [
    { id: 'm-1', roundCode: 'LSW-P1-M1', tournamentName: 'Longsword Open' },
    { id: 'm-2', roundCode: 'LSW-B-QF-M2', tournamentName: 'Longsword Open' },
    { id: 'm-3', roundCode: 'LSW-P1-M1', tournamentName: "Women's Longsword" },
  ],
  lices: [{ id: 'l-1', name: 'Piste 1' }],
};
const refused = (details: Record<string, unknown>, code = 'piste_busy'): ApiFailure => ({
  kind: 'http',
  status: 409,
  detail: 'An English sentence.',
  code,
  details: { matchId: 'm-2', conflictingMatchId: 'm-1', liceId: 'l-1', count: 1, ...details },
  validationErrors: null,
});

describe('a busy piste, in the reader’s language', () => {
  it('names the piste and the two bouts as the board does', () => {
    expect(pisteBusyRefusal(refused({}), en, names)).toBe(
      'Piste 1 is busy at that time: LSW-B-QF-M2 would overlap LSW-P1-M1.',
    );
    expect(pisteBusyRefusal(refused({}), fr, names)).toBe(
      'Piste 1 est occupée à cette heure : LSW-B-QF-M2 chevaucherait LSW-P1-M1.',
    );
  });

  it('says the Tournaments when they differ: two of one weapon have the same codes', () => {
    expect(pisteBusyRefusal(refused({ matchId: 'm-3' }), en, names)).toBe(
      "Piste 1 is busy at that time: LSW-P1-M1 · Women's Longsword would overlap LSW-P1-M1 · Longsword Open.",
    );
  });

  it('says that there are others', () => {
    expect(pisteBusyRefusal(refused({ count: 4 }), en, names)).toBe(
      'Piste 1 is busy at that time: LSW-B-QF-M2 would overlap LSW-P1-M1. Other overlaps in the same move: 3.',
    );
  });

  it('leaves a bout the board does not know, and every other refusal, to the shared words', () => {
    expect(pisteBusyRefusal(refused({ conflictingMatchId: 'm-9' }), en, names)).toBeNull();
    expect(pisteBusyRefusal(refused({ matchId: null }), en, names)).toBeNull();
    expect(pisteBusyRefusal(refused({}, 'bout_started'), en, names)).toBeNull();
    expect(pisteBusyRefusal({ kind: 'network' } as ApiFailure, en, names)).toBeNull();
  });
});
