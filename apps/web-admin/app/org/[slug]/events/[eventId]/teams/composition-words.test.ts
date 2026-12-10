import { describe, expect, it } from 'vitest';
import { createTranslator, getMessages } from '@myclash/i18n';
import type { TeamRuleFinding } from '@myclash/types/team-rules';
import { findingLine, VERDICT_WORD } from './composition-words';

/**
 * One sentence per finding (slice 7a T10, Calls 8 and 20). Lyon: Anna and Ben on seats 1 and 2,
 * Chloé on seat 3, David a Reserve.
 */
const en = createTranslator(getMessages('en'));
const fr = createTranslator(getMessages('fr'));

const LYON = [
  { personId: 'p-anna', name: 'Anna', position: 1, captain: false, checked: true },
  { personId: 'p-ben', name: 'Ben', position: 2, captain: false, checked: true },
  { personId: 'p-chloe', name: 'Chloé', position: 3, captain: true, checked: true },
  { personId: 'p-david', name: 'David', position: null, captain: false, checked: false },
];

const finding = (over: Partial<TeamRuleFinding>): TeamRuleFinding => ({
  kind: 'size',
  status: 'breaks',
  numbers: {},
  personIds: [],
  reason: null,
  acceptable: false,
  accepted: false,
  ...over,
});
const line = (over: Partial<TeamRuleFinding>) => findingLine(finding(over), LYON, en);

describe('findingLine', () => {
  // C13: the cap's ratings are those taken when each member was named. Every screen that words
  // the cap (the Teams cell, the dialog's refusal) gets the label from here.
  it('the cap: the total, how many it adds, the cap, and "ratings when named"', () => {
    const cap: Partial<TeamRuleFinding> = {
      kind: 'team_rating_total',
      numbers: { total: 4620, max: 4500, count: 3 },
    };
    expect(line(cap)).toBe('Total rating 4620 of the 3 best: at most 4500. (ratings when named)');
    expect(findingLine(finding(cap), LYON, fr)).toBe(
      'Note totale 4620 des 3 meilleurs : au plus 4500. (notes prises à la nomination)',
    );
  });

  it('a size rule, both bounds, and one bound said with its limit', () => {
    expect(line({ numbers: { size: 4, min: 3, max: 3 } })).toBe('Size 4: from 3 to 3.');
    expect(line({ numbers: { size: 2, min: 3 } })).toBe('Size 2: from 3 to 10.');
    expect(line({ numbers: { size: 5, max: 4 } })).toBe('Size 5: from 1 to 4.');
  });

  it('the Reserves and the two Club rules', () => {
    expect(line({ kind: 'reserves', numbers: { count: 2, max: 1 } })).toBe(
      '2 Reserves: at most 1.',
    );
    expect(line({ kind: 'club_same', status: 'incomplete', numbers: { best: 2, min: 3 } })).toBe(
      '2 of one Club on the seats: at least 3.',
    );
    expect(line({ kind: 'club_mixed', numbers: { best: 3, max: 2 } })).toBe(
      '3 of one Club on the seats: at most 2.',
    );
  });

  it('a rating range names the members above or below it, by name, in roster order', () => {
    const rated = (personIds: string[], numbers: Record<string, number>) =>
      line({ kind: 'member_rating', personIds, numbers });
    expect(rated(['p-chloe', 'p-anna'], { max: 1500 })).toBe('Anna, Chloé: rating above 1500.');
    expect(rated(['p-ben'], { min: 1000 })).toBe('Ben: rating below 1000.');
    // Above and below at once: both bounds, every member out of the range.
    const both: Partial<TeamRuleFinding> = {
      kind: 'member_rating',
      personIds: ['p-chloe', 'p-ben'],
      numbers: { min: 1400, max: 1700 },
    };
    expect(line(both)).toBe('Ben, Chloé: rating outside 1400 to 1700.');
    expect(findingLine(finding(both), LYON, fr)).toBe(
      'Ben, Chloé : note hors de la plage de 1400 à 1700.',
    );
  });

  it('a rating not taken names its members; no weapon says so, whichever rating rule', () => {
    const notTaken: Partial<TeamRuleFinding> = {
      kind: 'team_rating_total',
      status: 'missing',
      personIds: ['p-david'],
      numbers: { total: 3000, max: 4500, count: 3 },
      reason: 'rating_not_taken',
    };
    expect(line(notTaken)).toBe('David: no rating taken. Refresh the ratings.');
    for (const kind of ['member_rating', 'team_rating_total'] as const) {
      expect(line({ kind, status: 'missing', reason: 'no_weapon' })).toBe(
        'The tournament has no weapon: no rating can be read.',
      );
    }
  });

  it('the women rule (slice 7b): the count and the floor; a gender not known names Zoé', () => {
    expect(line({ kind: 'women', numbers: { count: 0, min: 1 } })).toBe(
      'Women on the seats: 0; at least 1.',
    );
    const paris = [
      { personId: 'p-xavier', name: 'Xavier', position: 1, captain: false, checked: true },
      { personId: 'p-zoe', name: 'Zoé', position: 2, captain: false, checked: true },
    ];
    const unknown = finding({
      kind: 'women',
      status: 'missing',
      numbers: { count: 0, min: 1 },
      personIds: ['p-zoe'],
      reason: 'gender_unknown',
    });
    expect(findingLine(unknown, paris, fr)).toBe(
      "Zoé : genre non connu. Renseignez-le sur la personne ; si l'inscription est liée à un compte, la personne titulaire du compte peut aussi le renseigner sur son profil.",
    );
    expect(findingLine(unknown, paris, en)).toBe(
      'Zoé: gender not known. Set it on the Person; a Fighter whose entry is linked to their account can also set it on their profile.',
    );
  });
});

describe('the chips (Call 8)', () => {
  it('five words, in English and in French', () => {
    const words = (t: typeof en) => Object.values(VERDICT_WORD).map((key) => t(key));
    expect(words(en)).toEqual([
      'Meets the rules',
      'Not complete',
      'Breaks a rule',
      'Missing data',
      'Accepted by the organiser',
    ]);
    expect(words(fr)).toEqual([
      'Respecte les règles',
      'Incomplète',
      'Enfreint une règle',
      'Données manquantes',
      "Acceptée par l'organisateur",
    ]);
  });

  // Hard rule 8: no team rule feeds rule 8, and its notice keeps its own words.
  it('no chip says rule 8’s "MyClash cannot check these Fighters"', () => {
    for (const t of [en, fr]) {
      const ruleEight = t('organizer.refereesPage.uncheckedFighters');
      for (const key of Object.values(VERDICT_WORD)) {
        expect(t(key)).not.toBe(ruleEight);
        expect(ruleEight).not.toContain(t(key));
      }
    }
  });
});
