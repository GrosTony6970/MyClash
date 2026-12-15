import { describe, expect, it } from 'vitest';
import type { ApiFailure } from '@myclash/api-client';
import { createTranslator, getMessages } from '@myclash/i18n';
import { kindRefusal, refusalKey } from './named-refusal';

/**
 * A League takes individual Tournaments only: League points belong to persons (rulings 729, 981).
 * The League doors and the database answer the same 409 reason, so one sentence names both; the
 * switch to team under a live League link has its own.
 */
const conflict = (reason: string): ApiFailure => ({
  kind: 'http',
  status: 409,
  detail: 'An English sentence from the API.',
  code: 'CONFLICT',
  details: { reason },
  validationErrors: null,
});

const en = createTranslator(getMessages('en'));
const fr = createTranslator(getMessages('fr'));

describe('the League refusals of a team Tournament', () => {
  it('a League link to a team Tournament says League points belong to persons', () => {
    expect(kindRefusal(conflict('team_tournament_league'), en)).toBe(
      'League points belong to persons.',
    );
    expect(kindRefusal(conflict('team_tournament_league'), fr)).toBe(
      'Les points de ligue appartiennent aux personnes.',
    );
  });

  it('a switch to team under a live League link says to remove the link first (ruling 981)', () => {
    expect(kindRefusal(conflict('league_link_blocks_team'), en)).toBe(
      'Remove the League link first: League points belong to persons.',
    );
    expect(kindRefusal(conflict('league_link_blocks_team'), fr)).toBe(
      "Retirez d'abord le lien à la ligue : les points de ligue appartiennent aux personnes.",
    );
  });
});

describe('the kind of a Tournament that holds an entrant', () => {
  it('a change of kind once the Tournament has entrants says its kind is fixed now', () => {
    expect(kindRefusal(conflict('entrant_kind_settled'), en)).toBe(
      'This tournament has entrants now, so its kind cannot change.',
    );
    expect(kindRefusal(conflict('entrant_kind_settled'), fr)).toBe(
      'Ce tournoi a maintenant des participants : son type ne peut plus changer.',
    );
  });
});

describe('the kind of a Tournament with a phase (ruling 1101)', () => {
  it('a change of kind once the Tournament has Pools or a bracket says to delete them first', () => {
    expect(kindRefusal(conflict('kind_locked_by_phase'), en)).toBe(
      'Delete the Pools and the bracket first: a tournament keeps its kind once it has Pools or a bracket.',
    );
    expect(kindRefusal(conflict('kind_locked_by_phase'), fr)).toBe(
      "Supprimez d'abord les poules et le tableau : un tournoi garde son type dès qu'il a des poules ou un tableau.",
    );
  });
});

describe("the refusals of a Tournament's pool rounds (0313)", () => {
  const coded = (code: string): ApiFailure => ({
    kind: 'http',
    status: 409,
    detail: 'An English sentence from the API.',
    code,
    details: { round: 1 },
    validationErrors: null,
  });

  it.each([
    [conflict('pool_round_above_format'), "This pool round is beyond the tournament's format."],
    [conflict('format_below_rounds'), 'Delete the later pool rounds first'],
    [conflict('swiss_with_pool_rounds'), 'A tournament with a Swiss phase has one pool round.'],
    [coded('format_round_drawn'), 'The next round is drawn already'],
    [coded('ranking_card_settled'), 'A bout of round 2 has started'],
  ])('names each in English and in French', (failure, english) => {
    expect(kindRefusal(failure, en)).toContain(english);
    const french = kindRefusal(failure, fr);
    expect(french).not.toBeNull();
    expect(french).not.toBe(kindRefusal(failure, en));
  });
});

describe('refusalKey reads the top-level code at any status', () => {
  const keys = { conflict: { a_reason: 'k.reason' }, code: { a_code: 'k.code' } };
  const coded = (status: number, code: string | null, details = null): ApiFailure => ({
    kind: 'http',
    status,
    detail: 'An English sentence from the API.',
    code,
    details,
    validationErrors: null,
  });

  it('finds a code on a 400 and on a 404', () => {
    expect(refusalKey(coded(400, 'a_code'), keys)).toBe('k.code');
    expect(refusalKey(coded(404, 'a_code'), keys)).toBe('k.code');
  });

  it('finds nothing for a code outside the map, a 404 NOT_FOUND, or no code', () => {
    expect(refusalKey(coded(404, 'NOT_FOUND'), keys)).toBeUndefined();
    expect(refusalKey(coded(409, 'CONFLICT'), keys)).toBeUndefined();
    expect(refusalKey(coded(400, null), keys)).toBeUndefined();
  });

  it('takes an inherited property name for no code, nor for a reason', () => {
    expect(refusalKey(coded(400, 'toString'), keys)).toBeUndefined();
    expect(refusalKey(conflict('constructor'), keys)).toBeUndefined();
  });
});

describe("Call 39, the Tournament tab’s side: Marc's default size 4 against a size rule of 3 to 3", () => {
  /** The 400 the Tournament tab's save gets, with the numbers the server sends and its English line. */
  const outside = (details: Record<string, unknown>): ApiFailure => ({
    kind: 'http',
    status: 400,
    detail: 'The default team size is outside the size rule.',
    code: 'team_default_size_outside_rule',
    details,
    validationErrors: null,
  });
  const NUMBERS = { min: 3, max: 3, defaultSize: 4 };

  it('names the rule and the way out, with its numbers', () => {
    expect(kindRefusal(outside(NUMBERS), en)).toBe(
      'The size rule allows 3 to 3. Widen the rule on the Team rules tab first, then change the default size.',
    );
    expect(kindRefusal(outside(NUMBERS), fr)).toBe(
      "La règle de taille permet de 3 à 3. Élargissez d'abord la règle dans l'onglet Règles d'équipe, puis changez la taille par défaut.",
    );
  });

  it('a body without a number says the plain sentence, never "{max}"', () => {
    expect(kindRefusal(outside({ min: 3, defaultSize: 4 }), en)).toBe(
      'The default team size is outside the size rule. Widen the size rule first, then change the default size.',
    );
    expect(kindRefusal(outside({ ...NUMBERS, max: '3' }), en)).not.toContain('{');
  });
});
