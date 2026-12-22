import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { DraftReport, ReadableDraftAction } from '@myclash/types';
import { I18nProvider } from '@/i18n/I18nProvider';
import { DraftActionsView } from './DraftActionsView';
import { PeopleReportLines } from './PeopleDraftLines';

/**
 * Claude's draft of people added to the Event (slice S6, ruling 1061), in the organiser's language:
 * who is added, who is left out and why, the new clubs, and after Apply what it did.
 */
type Locale = 'en' | 'fr';
type AddPeople = Extract<ReadableDraftAction, { kind: 'add_people' }>;

/** The text of each line: the main one, then one per list item. */
function linesOf(locale: Locale, node: ReactNode): string[] {
  const html = renderToStaticMarkup(<I18nProvider locale={locale}>{node}</I18nProvider>);
  return html
    .replace(/<(li|ul|div)\b[^>]*>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replaceAll('&#x27;', "'")
    .split('\n')
    .map((text) => text.trim())
    .filter(Boolean);
}
const draft = (locale: Locale, action: Omit<AddPeople, 'kind'>) =>
  linesOf(locale, <DraftActionsView actions={[{ kind: 'add_people', ...action }]} />);
const report = (locale: Locale, did: DraftReport) =>
  linesOf(locale, <PeopleReportLines report={did} />);

const SEVERAL: Omit<AddPeople, 'kind'> = {
  people: [
    { name: 'Léa Martin', club: 'AMHE Lyon', hemaRatingsId: '1234', hasEmail: true },
    { name: 'Tom Roux', hasEmail: true, sameName: true },
    { hasEmail: false },
  ],
  skipped: [
    { name: 'Paul Petit', reason: 'already_on_roster' },
    { name: 'Anna Blanc', reason: 'already_on_roster' },
    { name: 'Tom Roux', reason: 'repeated_in_list' },
  ],
  newClubs: [{ name: 'AMHE Lyon', like: 'Lyon AMHE' }, { name: 'Salle Test' }],
  knownClubs: [{ name: 'ACT', is: 'Amicale du Club Test' }, { name: 'XYZ' }],
};
const ONE: Omit<AddPeople, 'kind'> = {
  people: [{ name: 'Léa Martin', hasEmail: false }],
  skipped: [],
  newClubs: [],
  knownClubs: [],
};

describe('an erased person of a people draft (ruling 1067)', () => {
  // As the API answers the stored draft once Paul is erased: the marker for his name, and no club.
  const erased = {
    people: [
      { name: 'Removed profile 1a2b3c4d', hasEmail: false },
      { name: 'Tom Roux', hasEmail: false },
    ],
    skipped: [{ name: 'Removed profile 1a2b3c4d', reason: 'repeated_in_list' as const }],
    newClubs: [],
    knownClubs: [],
  };
  it.each([
    ['en', 'Removed profile 1a2b3c4d'],
    ['fr', 'Profil supprimé 1a2b3c4d'],
  ] as const)('is said in %s', (locale, words) => {
    const [main, skipped] = draft(locale, erased);
    expect(main).toContain(` ${words}, Tom Roux`);
    expect(skipped).toMatch(new RegExp(`: ${words}$`));
  });
});

describe('the words of a people draft', () => {
  it('in EN', () => {
    expect(draft('en', SEVERAL)).toEqual([
      'Add 3 people to the Event: Léa Martin (AMHE Lyon, HEMA Ratings 1234), Tom Roux, a person whose name cannot be shown',
      '2 with an email address',
      'Somebody of this name is already on the Event or in this list. If it is the same person, this adds them twice: Tom Roux',
      'Already on the Event, by email address or by name, not added again: Paul Petit, Anna Blanc',
      'The same as another person of the list, not added again: Tom Roux',
      'New clubs to review: AMHE Lyon (looks like Lyon AMHE), Salle Test',
      'Known by their abbreviation: ACT is Amicale du Club Test, XYZ is a club whose name cannot be shown',
    ]);
  });

  it('in FR', () => {
    expect(draft('fr', SEVERAL)).toEqual([
      "Ajouter 3 personnes à l'événement : Léa Martin (AMHE Lyon, HEMA Ratings 1234), Tom Roux, une personne dont le nom ne peut pas être affiché",
      '2 avec une adresse e-mail',
      "Quelqu'un de ce nom est déjà à l'événement ou dans cette liste. Si c'est la même personne, elle sera ajoutée deux fois : Tom Roux",
      "Déjà à l'événement, par l'adresse e-mail ou par le nom, pas de nouvel ajout : Paul Petit, Anna Blanc",
      'Comme une autre personne de la liste, pas de nouvel ajout : Tom Roux',
      'Nouveaux clubs à vérifier : AMHE Lyon (ressemble à Lyon AMHE), Salle Test',
      'Reconnus par leur abréviation : ACT est Amicale du Club Test, XYZ est un club dont le nom ne peut pas être affiché',
    ]);
  });

  it('for one person and nobody left out: one line, in the singular', () => {
    expect(draft('en', ONE)).toEqual(['Add 1 person to the Event: Léa Martin']);
    expect(draft('fr', ONE)).toEqual(["Ajouter 1 personne à l'événement : Léa Martin"]);
  });

  it('for one new club, in the singular', () => {
    const newClubs = [{ name: 'Salle Test' }];
    expect(draft('en', { ...ONE, newClubs })[1]).toBe('New club to review: Salle Test');
    expect(draft('fr', { ...ONE, newClubs })[1]).toBe('Nouveau club à vérifier : Salle Test');
  });
});

describe('the report of an applied people draft', () => {
  const ALL: DraftReport = {
    done: ['Léa Martin', 'Tom Roux'],
    skipped: [{ name: 'Paul Petit', reason: 'already_on_roster' }],
    notSaved: ['Anna Blanc'],
    withoutProfile: ['Léa Martin'],
    unmatchable: ['Tom Roux'],
    newClubs: ['Salle Test'],
  };

  it('in EN and in FR', () => {
    expect(report('en', ALL)).toEqual([
      '2 people added.',
      'Already on the Event, by email address or by name, not added again: Paul Petit',
      'Could not be saved, ask for them again in a new draft: Anna Blanc',
      'Added without a fighter profile: Léa Martin',
      'No club, HEMA Ratings number or email address, so nothing links the results of one Event to the next: Tom Roux',
      'New club to review: Salle Test',
    ]);
    expect(report('fr', ALL)).toEqual([
      '2 personnes ajoutées.',
      "Déjà à l'événement, par l'adresse e-mail ou par le nom, pas de nouvel ajout : Paul Petit",
      "Échec de l'enregistrement, à redemander dans un nouveau brouillon : Anna Blanc",
      'Ajout sans profil de combattant : Léa Martin',
      "Sans club, numéro HEMA Ratings ni adresse e-mail, donc rien ne relie les résultats d'un événement au suivant : Tom Roux",
      'Nouveau club à vérifier : Salle Test',
    ]);
  });

  it('names two people of one name twice: they are two', () => {
    const notSaved = ['Tom Roux', 'Tom Roux'];
    expect(report('en', { done: [], skipped: [], notSaved })[1]).toBe(
      'Could not be saved, ask for them again in a new draft: Tom Roux, Tom Roux',
    );
  });

  it.each([
    ['en', [], 'Nobody was added.'],
    ['fr', [], "Personne n'a été ajouté."],
    ['en', ['Léa Martin'], '1 person added.'],
    ['fr', ['Léa Martin'], '1 personne ajoutée.'],
  ] as const)('in %s for %o: one line, nothing left out', (locale, done, words) => {
    expect(report(locale, { done: [...done], skipped: [], notSaved: [] })).toEqual([words]);
  });
});
