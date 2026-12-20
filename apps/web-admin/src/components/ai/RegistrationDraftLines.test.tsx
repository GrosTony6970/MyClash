import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { DraftReport, ReadableDraftAction } from '@myclash/types';
import { I18nProvider } from '@/i18n/I18nProvider';
import { DraftActionsView } from './DraftActionsView';
import { PeopleReportLines } from './PeopleDraftLines';

/**
 * Claude's draft of people registered in a Tournament (slice S6, ruling 1061), in the organiser's
 * language: who, the places left, the Pools made already, who is left out, and after Apply what it did:
 * "registered", never "added".
 */
type Locale = 'en' | 'fr';
type Register = Omit<Extract<ReadableDraftAction, { kind: 'register' }>, 'kind'>;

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
const draft = (locale: Locale, action: Register) =>
  linesOf(locale, <DraftActionsView actions={[{ kind: 'register', ...action }]} />);
const report = (locale: Locale, did: DraftReport) =>
  linesOf(locale, <PeopleReportLines report={did} type="registrations_add" />);

const SEVERAL: Register = {
  tournament: 'Longsword Open',
  entrants: [{ name: 'Léa Martin', seed: 3 }, { name: 'Tom Roux' }, {}],
  skipped: [
    { name: 'Paul Petit', reason: 'withdrawn' },
    { name: 'Ana Costa', reason: 'registered' },
    { name: 'Nils Berg', reason: 'registered' },
    { name: 'Eva Blanc', reason: 'checked_in' },
    { name: 'Max Noir', reason: 'waitlist' },
    { name: 'Ida Holm', reason: 'disqualified' },
    { name: 'Tom Roux', reason: 'repeated_in_list' },
  ],
  placesLeft: 12,
  poolsMade: true,
};
const ONE: Register = {
  entrants: [{ name: 'Léa Martin' }],
  skipped: [],
  placesLeft: null,
  poolsMade: false,
};

describe('the words of a registrations draft', () => {
  it('in EN', () => {
    expect(draft('en', SEVERAL)).toEqual([
      'Register 3 people in Longsword Open: Léa Martin (seed 3), Tom Roux, a person whose name cannot be shown',
      '12 places left before these registrations',
      'The Pools are made already: these people are in no Pool until you put them in one, on the Pools page',
      'Given more than once in the list: Tom Roux',
      'Registered already: Ana Costa, Nils Berg',
      'Checked in already: Eva Blanc',
      'On the waiting list, not moved: Max Noir',
      'Withdrawn, not put back: Paul Petit',
      'Disqualified, not put back: Ida Holm',
    ]);
  });

  it('in FR', () => {
    expect(draft('fr', SEVERAL)).toEqual([
      'Inscrire 3 personnes dans Longsword Open : Léa Martin (tête de série 3), Tom Roux, une personne dont le nom ne peut pas être affiché',
      '12 places libres avant ces inscriptions',
      'Les poules sont déjà faites : ces personnes ne sont dans aucune poule tant que vous ne les y mettez pas, sur la page des poules',
      'Plusieurs fois dans la liste : Tom Roux',
      'Inscription déjà faite : Ana Costa, Nils Berg',
      'Présence déjà pointée : Eva Blanc',
      "Sur la liste d'attente, sans changement : Max Noir",
      'Retrait du tournoi, sans changement : Paul Petit',
      'Disqualification, sans changement : Ida Holm',
    ]);
  });

  it('for one person in a Tournament with no limit: one line, in the singular', () => {
    expect(draft('en', ONE)).toEqual([
      'Register 1 person in a Tournament whose name cannot be shown: Léa Martin',
    ]);
    expect(draft('fr', { ...ONE, placesLeft: 1 })[1]).toBe('1 place libre avant cette inscription');
    expect(draft('en', { ...ONE, placesLeft: 1 })[1]).toBe('1 place left before this registration');
  });
});

describe('the report of an applied registrations draft', () => {
  const ALL: DraftReport = {
    done: ['Léa Martin', 'Tom Roux'],
    skipped: [{ name: 'Ana Costa', reason: 'registered' }],
    notSaved: ['Paul Petit'],
    noPlace: ['Eva Blanc'],
  };

  it('in EN and in FR', () => {
    expect(report('en', ALL)).toEqual([
      '2 people registered.',
      'Registered already: Ana Costa',
      'No place was left for: Eva Blanc',
      'Could not be saved, ask for them again in a new draft: Paul Petit',
    ]);
    expect(report('fr', ALL)).toEqual([
      '2 personnes inscrites.',
      'Inscription déjà faite : Ana Costa',
      "Il n'y avait plus de place pour : Eva Blanc",
      "Échec de l'enregistrement, à redemander dans un nouveau brouillon : Paul Petit",
    ]);
  });

  it.each([
    ['en', [], 'Nobody was registered.'],
    ['fr', [], "Personne n'a été inscrit."],
    ['en', ['Léa Martin'], '1 person registered.'],
    ['fr', ['Léa Martin'], '1 personne inscrite.'],
  ] as const)('in %s for %o: one line, nothing left out', (locale, done, words) => {
    expect(report(locale, { done: [...done], skipped: [], notSaved: [] })).toEqual([words]);
  });
});
