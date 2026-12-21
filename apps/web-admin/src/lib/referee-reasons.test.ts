import { createTranslator, getMessages } from '@myclash/i18n';
import { REFEREE_REASON_CODES } from '@myclash/rulesets/scheduling/referee-checker';
import { describe, expect, it } from 'vitest';
import { assignFailureText, takenOffNote } from './referee-reasons';
import {
  refereeReasonText,
  refereeReasonsText,
} from '@myclash/rulesets/scheduling/referee-reason-text';

/**
 * Every code the checker can give has words, in both languages. The list comes from the
 * checker at run time, so a code added there reds here until it is worded — the i18n
 * sweep alone cannot tell, because a key built from a code is never a literal.
 */
describe('the referee reason words', () => {
  const codes = [...REFEREE_REASON_CODES, 'missing_qualification', 'other_place'] as const;

  it.each(['en', 'fr'] as const)('every checker code resolves in %s', (locale) => {
    const t = createTranslator(getMessages(locale));
    for (const code of codes) {
      const line = refereeReasonText(t, code, 'Longsword · A');
      expect(line, code).not.toMatch(/organizer\.refereeBoard/);
      expect(line, code).not.toContain('{against}');
      expect(line.length, code).toBeGreaterThan(0);
    }
  });

  it('names what the reason is against, and leaves it out where there is nothing', () => {
    const t = createTranslator(getMessages('en'));
    expect(refereeReasonText(t, 'fights_overlap', 'Longsword · A')).toBe(
      'fights at the same time (Longsword · A)',
    );
    expect(refereeReasonText(t, 'outside_availability', '')).toBe(
      'outside their declared availability',
    );
    // The cap's `against` is the day's bout total, not a name.
    expect(refereeReasonText(t, 'cap', '9')).toBe('past the daily bout cap (9 bouts that day)');
    expect(refereeReasonText(t, 'rest', 'Longsword · B')).toBe(
      'no rest since another duty (Longsword · B)',
    );
  });

  it('joins several, from a checker reason or a picker reason alike', () => {
    const t = createTranslator(getMessages('en'));
    expect(
      refereeReasonsText(t, [
        { code: 'own_pool', against: { label: 'Pool A' } },
        { code: 'two_roles', label: 'Pool A' },
      ]),
    ).toBe('fights in this Pool (Pool A); already holds another role here (Pool A)');
  });
});

describe('a referee door that refuses, in words', () => {
  const failure = (code: string) =>
    ({
      ok: false,
      kind: 'http',
      status: 409,
      code,
      detail: 'The API sentence',
      details: null,
    }) as never;

  it.each([
    [
      'en',
      'referee_board_locked',
      'Referee assignments are locked. Unlock them on the Referees page first.',
    ],
    [
      'en',
      'referee_duty_started',
      'Every bout here has started, so nothing was changed. Change the referee of one bout on the Pools, Swiss or Bracket page.',
    ],
    [
      'fr',
      'referee_duty_started',
      'Tous les matchs ont commencé ici : rien n’a été changé. L’arbitre d’un seul match se change sur la page des poules, des rondes suisses ou du tableau.',
    ],
    [
      'en',
      'referee_pool_changed',
      'A bout or a referee here changed meanwhile. Nothing was saved: reload the page and try again.',
    ],
    [
      'en',
      'referee_in_other_place',
      'This referee already holds this role on at least one of these bouts, in another place. Pick somebody else.',
    ],
    [
      'fr',
      'referee_in_other_place',
      'Cet arbitre tient déjà ce rôle sur au moins un de ces matchs, à un autre poste. Choisissez quelqu’un d’autre.',
    ],
    [
      'en',
      'referee_has_refereed',
      'This person has refereed a bout, so they stay on the referee list with their assignments. Take them off the bouts to come on the Referees page.',
    ],
    [
      'fr',
      'referee_has_refereed',
      'Cette personne a arbitré un match : elle reste dans la liste des arbitres, avec ses affectations. Retirez-la des matchs à venir sur la page Arbitres.',
    ],
    [
      'en',
      'referee_no_place',
      'No place here takes this role any more. Nothing was saved: reload the page.',
    ],
    [
      'fr',
      'referee_no_place',
      'Plus aucun poste ne prend ce rôle ici. Rien n’a été enregistré : rechargez la page.',
    ],
    ['en', 'referee_no_bout', 'Every bout here is voided: there is nothing to referee.'],
    ['fr', 'referee_no_bout', 'Tous les matchs sont annulés ici : il n’y a rien à arbitrer.'],
    [
      'fr',
      'referee_pool_changed',
      'Un match ou un arbitre a changé ici entre-temps. Rien n’a été enregistré : rechargez la page et réessayez.',
    ],
  ] as const)('%s: %s', (locale, code, words) => {
    const t = createTranslator(getMessages(locale));
    expect(assignFailureText(t, failure(code), 'fallback')).toBe(words);
  });

  it('a code it does not know keeps the API sentence', () => {
    const t = createTranslator(getMessages('en'));
    expect(assignFailureText(t, failure('something_else'), 'fallback')).toBe('The API sentence');
  });

  it('says what a take-off left on bouts that have started, and nothing when all of it went', () => {
    const say = (locale: 'en' | 'fr', stayed: number) =>
      takenOffNote(createTranslator(getMessages(locale)), { deleted: 4, stayed });
    expect(say('en', 3)).toBe('Bouts that have started keep their referee. Assignments kept: 3');
    expect(say('fr', 3)).toBe(
      'Les matchs commencés gardent leur arbitre. Affectations gardées : 3',
    );
    expect(say('en', 0)).toBeNull();
  });
});
