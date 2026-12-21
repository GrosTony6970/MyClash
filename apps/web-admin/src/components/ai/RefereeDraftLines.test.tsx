import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type {
  DraftReport,
  ReadableDraftAction,
  ReadablePoolCrewDraft,
  ReadableRosterDraft,
} from '@myclash/types';
import { I18nProvider } from '@/i18n/I18nProvider';
import { DraftActionsView } from './DraftActionsView';
import { PeopleReportLines } from './PeopleDraftLines';
import { CrewReportLines } from './RefereeDraftLines';

/**
 * Claude's drafts of the Event's referees (slice S8, ruling 1063), in the organiser's language: person by
 * person, each thing said only when it is so. These words are what Marie says yes to.
 */
type Locale = 'en' | 'fr';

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
const draft = (locale: Locale, action: ReadableDraftAction) =>
  linesOf(locale, <DraftActionsView actions={[action]} />);

const ROSTER: ReadableRosterDraft = {
  kind: 'update_referees',
  changes: [
    { name: 'Anna Costa', added: true, rolesHeld: ['Table'], roles: ['Assesseur', 'Déclarant'] },
    {
      name: 'Léo Blanc',
      added: false,
      rolesHeld: [],
      roles: [],
      days: {
        before: [],
        after: [{ date: '2026-03-14', from: '00:00', to: '16:00' }, { date: '2026-03-15' }],
        dutiesOutside: 2,
      },
    },
  ],
  off: [
    { name: 'Marc Roux', duties: 1 },
    { name: 'Jean Martin', club: null, duties: 3 },
    { duties: 0 },
  ],
  unchanged: [{ name: 'Paul Petit' }],
};

describe('the words of a referee list draft', () => {
  it('in EN', () => {
    expect(draft('en', ROSTER)).toEqual([
      "Change 5 people on the Event's referee list:",
      'Anna Costa comes onto the referee list',
      'Anna Costa has these roles from an earlier time on the list: Table',
      'Anna Costa gets the roles: Assesseur, Déclarant',
      'Days of Léo Blanc: every day → Sat 14 Mar, 00:00 to 16:00 · Sun 15 Mar',
      '2 assignments of Léo Blanc are outside the new days. They stay until you change them.',
      'Marc Roux leaves the referee list, with 1 assignment',
      'Jean Martin (no club) leaves the referee list, with 3 assignments',
      'a person whose name cannot be shown leaves the referee list',
      'The MyClash profile of each person added is marked as a referee',
      'On the referee list already, as asked: Paul Petit',
    ]);
  });

  it('in FR', () => {
    expect(draft('fr', ROSTER)).toEqual([
      "Modifier 5 personnes de la liste des arbitres de l'événement :",
      'Anna Costa entre dans la liste des arbitres',
      'Anna Costa a déjà ces rôles, d’un précédent passage dans la liste : Table',
      'Anna Costa reçoit les rôles : Assesseur, Déclarant',
      'Jours de Léo Blanc : tous les jours → sam. 14 mars, de 00:00 à 16:00 · dim. 15 mars',
      '2 affectations de Léo Blanc sont hors des nouveaux jours. Elles restent jusqu’à ce que vous les changiez.',
      'Marc Roux quitte la liste des arbitres, avec 1 affectation',
      'Jean Martin (sans club) quitte la liste des arbitres, avec 3 affectations',
      'une personne dont le nom ne peut pas être affiché quitte la liste des arbitres',
      'Le profil MyClash de chaque personne ajoutée est marqué comme arbitre',
      'Déjà dans la liste des arbitres, comme demandé : Paul Petit',
    ]);
  });

  it('for one person: nothing that is not so', () => {
    const one: ReadableRosterDraft = {
      ...ROSTER,
      changes: [{ name: 'Paul Petit', added: false, rolesHeld: [], roles: ['Table'] }],
      off: [],
      unchanged: [],
    };
    expect(draft('en', one)).toEqual([
      "Change 1 person on the Event's referee list:",
      'Paul Petit gets the roles: Table',
    ]);
  });
});

const CREW: ReadablePoolCrewDraft = {
  kind: 'set_pool_crew',
  tournament: 'Longsword Open',
  pool: 'Pool 3',
  places: [
    {
      role: 'Déclarant',
      referee: { name: 'Jean Martin', club: 'Lyon AMHE' },
      leaving: [
        { name: 'Paul Petit', bouts: 7 },
        { name: 'Léo Blanc', bouts: 1 },
      ],
      own: [
        { bout: 'LSW-P3-M01', keeps: [{ name: 'Paul Petit' }] },
        { bout: 'LSW-P3-M02', keeps: [] },
      ],
      nobodyOn: ['LSW-P3-M02', 'LSW-P3-M04'],
      warnings: [{ code: 'rest', label: 'Sabre · Pool 1', words: 'no rest since another duty' }],
    },
    {
      role: 'Table',
      referee: null,
      leaving: [{ name: 'Marc Roux', bouts: 0 }],
      own: [],
      nobodyOn: 'every bout',
      warnings: [],
    },
  ],
  unchanged: [{ role: 'Assesseur', referee: { name: 'Anna Costa' } }],
};

describe('the words of a draft of the referees of a Pool', () => {
  it('in EN', () => {
    expect(draft('en', CREW)).toEqual([
      'Set the referees of Pool 3 in Longsword Open:',
      'Déclarant: Jean Martin (Lyon AMHE)',
      'Déclarant: who goes: Paul Petit (7 bouts), Léo Blanc (1 bout)',
      'Déclarant: Jean Martin (Lyon AMHE) fights in LSW-P3-M01, which stays with Paul Petit',
      'Déclarant: Jean Martin (Lyon AMHE) fights in LSW-P3-M02, which has nobody in this role',
      'Déclarant: nobody is left on LSW-P3-M04',
      'Déclarant: to confirm for Jean Martin (Lyon AMHE): no rest since another duty (Sabre · Pool 1). Applying this draft confirms it.',
      'Table: nobody',
      'Table: who goes: Marc Roux',
      'Table: nobody is left on any bout of this Pool',
      'So already: Assesseur: Anna Costa',
    ]);
  });

  it('in FR', () => {
    expect(draft('fr', CREW)).toEqual([
      'Désigner les arbitres de Pool 3 dans Longsword Open :',
      'Déclarant : Jean Martin (Lyon AMHE)',
      'Déclarant : qui part : Paul Petit (7 assauts), Léo Blanc (1 assaut)',
      'Déclarant : Jean Martin (Lyon AMHE) combat dans LSW-P3-M01, qui reste à Paul Petit',
      'Déclarant : Jean Martin (Lyon AMHE) combat dans LSW-P3-M02, qui n’a personne dans ce rôle',
      'Déclarant : plus personne sur LSW-P3-M04',
      'Déclarant : à confirmer pour Jean Martin (Lyon AMHE) : sans repos depuis un autre arbitrage (Sabre · Pool 1). Appliquer ce brouillon le confirme.',
      'Table : personne',
      'Table : qui part : Marc Roux',
      'Table : plus personne sur aucun assaut de cette poule',
      'Déjà ainsi : Assesseur : Anna Costa',
    ]);
  });

  it('a name that cannot be shown is said to be hidden', () => {
    const hidden: ReadablePoolCrewDraft = {
      kind: 'set_pool_crew',
      places: [{ ...CREW.places[1]!, leaving: [{ bouts: 2 }], nobodyOn: [] }],
      unchanged: [],
    };
    expect(draft('en', hidden)).toEqual([
      'Set the referees of a Pool whose name cannot be shown in a Tournament whose name cannot be shown:',
      'Table: nobody',
      'Table: who goes: a person whose name cannot be shown (2 bouts)',
    ]);
  });
});

describe('the report of an applied draft of the referees of a Pool', () => {
  const crew = {
    set: [{ role: 'Déclarant', referee: { name: 'Jean Martin', club: 'Lyon AMHE' } }],
    notSet: [{ role: 'Table', referee: null }],
  };
  const report = (locale: Locale, did: typeof crew) =>
    linesOf(locale, <CrewReportLines crew={did} />);

  it('says which places stand, and which do not', () => {
    expect(report('en', crew)).toEqual([
      'Referees set: Déclarant: Jean Martin (Lyon AMHE)',
      'Not set, because a referee or a bout changed meanwhile. Ask for them again in a new draft: Table: nobody',
    ]);
    expect(report('fr', crew)).toEqual([
      'Arbitres désignés : Déclarant : Jean Martin (Lyon AMHE)',
      'Non désigné, car un arbitre ou un assaut a changé entre-temps. Redemandez dans un nouveau brouillon : Table : personne',
    ]);
    expect(report('en', { ...crew, notSet: [] })).toHaveLength(1);
  });
});

describe('the report of an applied referee list draft', () => {
  const report = (locale: Locale, did: DraftReport) =>
    linesOf(locale, <PeopleReportLines report={did} type="referee_roster" />);

  it('says how many were changed, who was as asked, and whose change was not saved whole', () => {
    const did: DraftReport = {
      done: ['Marc Roux', 'Anna Costa'],
      skipped: [{ name: 'Paul Petit', reason: 'already_as_asked' }],
      notSaved: ['Léo Blanc'],
    };
    expect(report('en', did)).toEqual([
      '2 people changed on the referee list.',
      'On the referee list already, as asked: Paul Petit',
      'Not saved, or only in part. Check them on the Referees page, then ask for them again in a new draft: Léo Blanc',
    ]);
    expect(report('fr', did)).toEqual([
      '2 personnes modifiées dans la liste des arbitres.',
      'Déjà dans la liste des arbitres, comme demandé : Paul Petit',
      'Non enregistré, ou seulement en partie. Vérifiez sur la page Arbitres, puis redemandez dans un nouveau brouillon : Léo Blanc',
    ]);
  });
});
