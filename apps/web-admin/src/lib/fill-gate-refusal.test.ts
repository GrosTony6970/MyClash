import { describe, expect, it } from 'vitest';
import type { ApiFailure } from '@myclash/api-client';
import { createTranslator, getMessages } from '@myclash/i18n';
import { fillGateRefusal } from './fill-gate-refusal';

/**
 * The fill's Pools gate names its reason on its 409 (slice 10 Call 5), and a seeding that cannot
 * run yet its code on its 400: the fill and the reseed say it in the reader's language, never the
 * API's English sentence.
 */
const refused = (
  status: number,
  details: Record<string, unknown> | null,
  code = 'CONFLICT',
): ApiFailure => ({
  kind: 'http',
  status,
  detail: 'An English sentence from the API.',
  code,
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

  it('by Swiss rank before the Swiss phase is over: its 400 code and its rounds, said', () => {
    const r = refused(400, { roundsCompleted: 2, roundCount: 5 }, 'swiss_not_finished');
    expect(fillGateRefusal(r, en)).toBe(
      'Seeding by Swiss rank needs a finished Swiss phase (2 of 5 rounds are complete). Finish ' +
        'its rounds, or finalise the standings early if the phase is cut short.',
    );
    expect(fillGateRefusal(r, fr)).toBe(
      'Le tirage par rang suisse demande une phase suisse terminée (rondes terminées : 2 sur 5). ' +
        'Finissez ses rondes, ou figez le classement plus tôt si la phase est écourtée.',
    );
  });

  it('by Swiss rank with no Swiss phase: its own 400 code, said', () => {
    const r = refused(400, null, 'swiss_phase_missing');
    expect(fillGateRefusal(r, en)).toBe(
      'Seeding by Swiss rank needs a Swiss phase, and this tournament has none. Pick another ' +
        'strategy, or generate the Swiss phase first.',
    );
    expect(fillGateRefusal(r, fr)).toBe(
      "Le tirage par rang suisse demande une phase suisse, et ce tournoi n'en a pas. Choisissez " +
        "une autre stratégie, ou générez d'abord la phase suisse.",
    );
  });

  it('by Pool rank with no Pool phase: its 400 code, said', () => {
    const r = refused(400, null, 'pool_rank_needs_pools');
    expect(fillGateRefusal(r, en)).toBe(
      'Seeding by pool rank needs a pool phase, and this tournament has none. Pick another ' +
        'strategy, or generate pools first.',
    );
    expect(fillGateRefusal(r, fr)).toBe(
      "Le tirage par rang de poule demande une phase de poules, et ce tournoi n'en a pas. " +
        "Choisissez une autre stratégie, ou générez d'abord les poules.",
    );
  });

  // S2 part 3, Task 10: a last round with levels and bracket seats for its Lower Pools.
  it.each([
    [
      'lower_seats_fill_bracket',
      'The bracket seats for the Lower Pools leave the Upper Pools none. Give the Lower Pools fewer seats in the format, or make the bracket larger.',
      'Les places du tableau réservées aux poules de niveau inférieur ne laissent aucune place aux poules de niveau supérieur. Réduisez-les dans le format, ou agrandissez le tableau.',
    ],
    [
      'pool_place_with_lower_seats',
      'With bracket seats for the Lower Pools, the bracket seeds overall, the Lower seats last. Choose overall seeding.',
      'Avec des places du tableau pour les poules de niveau inférieur, le tableau se remplit au classement général, ces places en dernier. Choisissez le classement général.',
    ],
  ])('a last round with levels: %s, said', (code, english, french) => {
    const r = refused(400, null, code);
    expect(fillGateRefusal(r, en)).toBe(english);
    expect(fillGateRefusal(r, fr)).toBe(french);
  });

  it('any other answer: null, so the caller says its own', () => {
    expect(fillGateRefusal(refused(400, null, 'BAD_REQUEST'), en)).toBeNull();
    expect(fillGateRefusal(refused(409, { blockingMatchIds: ['m1'] }), en)).toBeNull();
    expect(
      fillGateRefusal(refused(409, { reason: 'team_tournament_not_supported' }), en),
    ).toBeNull();
    expect(fillGateRefusal(refused(400, { reason: 'pools_not_finished' }), en)).toBeNull();
    expect(fillGateRefusal({ kind: 'network' }, en)).toBeNull();
  });
});
