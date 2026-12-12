import { describe, expect, it } from 'vitest';
import type { ApiFailure } from '@myclash/api-client';
import { createTranslator, getMessages } from '@myclash/i18n';
import { fillGateRefusal } from './fill-gate-refusal';

/**
 * The fill's Pools gate names its reason on its 409 (slice 10 Call 5): the fill and the reseed
 * say it in the reader's language, never the API's English sentence.
 */
const refused = (status: number, details: Record<string, unknown> | null): ApiFailure => ({
  kind: 'http',
  status,
  detail: 'An English sentence from the API.',
  code: 'CONFLICT',
  details,
  validationErrors: null,
});

const en = createTranslator(getMessages('en'));
const fr = createTranslator(getMessages('fr'));

describe('fillGateRefusal', () => {
  it('a Pool still running: the Pools are not finished', () => {
    const r = refused(409, { reason: 'pools_not_finished' });
    expect(fillGateRefusal(r, en)).toBe('Pools have not finished yet');
    expect(fillGateRefusal(r, fr)).toBe('Les poules ne sont pas encore terminées');
  });

  it('no Pool with a result: generate and fight the Pools first', () => {
    const r = refused(409, { reason: 'no_pool_data' });
    expect(fillGateRefusal(r, en)).toBe(
      'No pool has a result yet: generate the pools and fight them first.',
    );
    expect(fillGateRefusal(r, fr)).toBe(
      "Aucune poule n'a encore de résultat : générez les poules et faites disputer leurs " +
        "combats d'abord.",
    );
  });

  it('any other answer: null, so the caller says its own', () => {
    expect(fillGateRefusal(refused(409, { blockingMatchIds: ['m1'] }), en)).toBeNull();
    expect(
      fillGateRefusal(refused(409, { reason: 'team_tournament_not_supported' }), en),
    ).toBeNull();
    expect(fillGateRefusal(refused(400, { reason: 'pools_not_finished' }), en)).toBeNull();
    expect(fillGateRefusal({ kind: 'network' }, en)).toBeNull();
  });
});
