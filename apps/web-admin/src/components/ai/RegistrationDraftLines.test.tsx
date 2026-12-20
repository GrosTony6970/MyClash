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
 * "registered", never "added". And her draft of people taken out of one: who, and the bouts that go.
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
type Unregister = Omit<Extract<ReadableDraftAction, { kind: 'unregister' }>, 'kind'>;
const removal = (locale: Locale, action: Unregister) =>
  linesOf(locale, <DraftActionsView actions={[{ kind: 'unregister', ...action }]} />);
type ReportType = 'registrations_add' | 'registrations_remove';
const report = (locale: Locale, did: DraftReport, type: ReportType = 'registrations_add') =>
  linesOf(locale, <PeopleReportLines report={did} type={type} />);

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
  bracketMade: true,
};
const ONE: Register = {
  entrants: [{ name: 'Léa Martin' }],
  skipped: [],
  placesLeft: null,
  poolsMade: false,
  bracketMade: false,
};
/** Two people of one name: the club of each says which one, in the draft, the skips and the report. */
const TWO_OF_A_NAME: Register = {
  tournament: 'Longsword Open',
  entrants: [
    { name: 'Jean Martin', club: 'Lyon AMHE', seed: 3, seedTaken: true },
    { name: 'Jean Martin', club: null },
  ],
  skipped: [{ name: 'Jean Martin', club: 'Salle Test', reason: 'waitlist' }],
  placesLeft: null,
  poolsMade: false,
  bracketMade: false,
};

describe('the words of a registrations draft', () => {
  it('in EN', () => {
    expect(draft('en', SEVERAL)).toEqual([
      'Register 3 people in Longsword Open: Léa Martin (seed 3), Tom Roux, a person whose name cannot be shown',
      '12 places left before this draft',
      'The Pools are made already: these people are in no Pool until you put them in one, on the Pools page. A Pool takes somebody only until its first bout is fought.',
      'The bracket is drawn already: these people are in no bout of it',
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
      '12 places libres avant ce brouillon',
      "Les poules sont déjà faites : ces personnes ne sont dans aucune poule tant que vous ne les y mettez pas, sur la page des poules. Une poule n'accepte plus personne après son premier combat.",
      'Le tableau est déjà tiré : ces personnes ne sont dans aucun de ses combats',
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
    expect(draft('fr', { ...ONE, placesLeft: 1 })[1]).toBe('1 place libre avant ce brouillon');
    expect(draft('en', { ...ONE, placesLeft: 1 })[1]).toBe('1 place left before this draft');
  });

  it('for one person, when the Pools are made and the bracket is drawn', () => {
    const made = { ...ONE, poolsMade: true, bracketMade: true };
    expect(draft('en', made).slice(1)).toEqual([
      'The Pools are made already: this person is in no Pool until you put them in one, on the Pools page. A Pool takes somebody only until its first bout is fought.',
      'The bracket is drawn already: this person is in no bout of it',
    ]);
    expect(draft('fr', made).slice(1)).toEqual([
      "Les poules sont déjà faites : cette personne n'est dans aucune poule tant que vous ne l'y mettez pas, sur la page des poules. Une poule n'accepte plus personne après son premier combat.",
      "Le tableau est déjà tiré : cette personne n'est dans aucun de ses combats",
    ]);
  });

  it('of two people of one name: each with their club, and whose seed is taken', () => {
    expect(draft('en', TWO_OF_A_NAME)).toEqual([
      'Register 2 people in Longsword Open: Jean Martin (Lyon AMHE, seed 3), Jean Martin (no club)',
      'Same seed as somebody already in the Tournament: Jean Martin (Lyon AMHE)',
      'On the waiting list, not moved: Jean Martin (Salle Test)',
    ]);
    expect(draft('fr', TWO_OF_A_NAME)).toEqual([
      'Inscrire 2 personnes dans Longsword Open : Jean Martin (Lyon AMHE, tête de série 3), Jean Martin (sans club)',
      "Même tête de série qu'une personne déjà dans le tournoi : Jean Martin (Lyon AMHE)",
      "Sur la liste d'attente, sans changement : Jean Martin (Salle Test)",
    ]);
  });
});

describe('the words of a draft of people taken out', () => {
  const LEAVERS: Unregister = {
    tournament: 'Longsword Open',
    entrants: [
      { name: 'Jean Martin', club: 'Lyon AMHE', bouts: 2 },
      { name: 'Jean Martin', club: null, bouts: 1 },
      { name: 'Léa Roux', bouts: 0 },
    ],
    bouts: 2,
  };
  const one = (bouts: number): Unregister => ({ entrants: [{ name: 'Léa Roux', bouts }], bouts });

  it('of several, in EN and in FR', () => {
    expect(removal('en', LEAVERS)).toEqual([
      'Take 3 people out of Longsword Open: Jean Martin (Lyon AMHE, 2 bouts), Jean Martin (no club, 1 bout), Léa Roux',
      'These people leave the Tournament, its Pools and its bracket, and stay on the Event',
      '2 bouts not yet fought are deleted',
      'Nobody moves up from the waiting list into the Tournament',
    ]);
    expect(removal('fr', LEAVERS)).toEqual([
      'Désinscrire 3 personnes de Longsword Open : Jean Martin (Lyon AMHE, 2 combats), Jean Martin (sans club, 1 combat), Léa Roux',
      "Ces personnes quittent le tournoi, ses poules et son tableau, et restent dans l'événement",
      '2 combats pas encore disputés sont supprimés',
      "Personne ne passe de la liste d'attente au tournoi",
    ]);
  });

  it('of one person, with one bout or none', () => {
    expect(removal('en', one(1)).slice(0, 3)).toEqual([
      'Take 1 person out of a Tournament whose name cannot be shown: Léa Roux (1 bout)',
      'This person leaves the Tournament, its Pools and its bracket, and stays on the Event',
      '1 bout not yet fought is deleted',
    ]);
    expect(removal('fr', one(1)).slice(1, 3)).toEqual([
      "Cette personne quitte le tournoi, ses poules et son tableau, et reste dans l'événement",
      '1 combat pas encore disputé est supprimé',
    ]);
    expect(removal('en', one(0))[2]).toBe('No bout is deleted');
    expect(removal('fr', one(0))[2]).toBe("Aucun combat n'est supprimé");
  });

  it.each([
    ['en', [], 'Nobody was taken out.'],
    ['fr', [], "Personne n'a été désinscrit."],
    ['en', ['Léa Roux'], '1 person taken out of the Tournament.'],
    ['fr', ['Léa Roux'], '1 personne désinscrite du tournoi.'],
    ['en', ['Léa Roux', 'Tom Roux'], '2 people taken out of the Tournament.'],
    ['fr', ['Léa Roux', 'Tom Roux'], '2 personnes désinscrites du tournoi.'],
  ] as const)('its report in %s for %o says "taken out"', (locale, done, words) => {
    const did = { done: [...done], skipped: [], notSaved: [] };
    expect(report(locale, did, 'registrations_remove')).toEqual([words]);
  });

  it('its report names who could not be taken out: a bout of theirs may be gone', () => {
    const did: DraftReport = {
      done: [],
      skipped: [],
      notSaved: [{ name: 'Jean Martin', club: null }],
    };
    expect(report('en', did, 'registrations_remove')[1]).toBe(
      'Not taken out by this draft, but a bout of theirs may be deleted already. Check the Tournament, then ask for them again in a new draft: Jean Martin (no club)',
    );
    expect(report('fr', did, 'registrations_remove')[1]).toBe(
      'Pas de désinscription par ce brouillon, mais un combat à venir est peut-être déjà supprimé. Vérifiez le tournoi, puis redemandez dans un nouveau brouillon : Jean Martin (sans club)',
    );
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

  it('of two people of one name: each with their club', () => {
    const did: DraftReport = {
      done: ['Léa Martin'],
      skipped: [{ name: 'Jean Martin', club: 'Lyon AMHE', reason: 'registered' }],
      notSaved: [{ name: 'Jean Martin', club: null }],
    };
    expect(report('en', did).slice(1)).toEqual([
      'Registered already: Jean Martin (Lyon AMHE)',
      'Could not be saved, ask for them again in a new draft: Jean Martin (no club)',
    ]);
    expect(report('fr', did).at(-1)).toBe(
      "Échec de l'enregistrement, à redemander dans un nouveau brouillon : Jean Martin (sans club)",
    );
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
