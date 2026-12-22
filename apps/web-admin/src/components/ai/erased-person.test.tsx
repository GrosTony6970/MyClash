import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { DraftReport, ReadableDraftAction, ReadablePoolRound } from '@myclash/types';
import { I18nProvider } from '@/i18n/I18nProvider';
import { DraftActionsView } from './DraftActionsView';
import { PeopleReportLines } from './PeopleDraftLines';
import { CrewReportLines } from './RefereeDraftLines';

/**
 * An erased person in Claude's drafts (ruling 1067). MyClash stores "Removed profile 1a2b3c4d" for their
 * name, in English; every view of a draft says it in the organiser's language, inside its own sentence.
 */
type Locale = 'en' | 'fr';
const MARKER = 'Removed profile 1a2b3c4d';
const ERASED = { name: MARKER };

/** The lines that say the marker, in either language. */
function linesOf(locale: Locale, node: ReactNode): string[] {
  const html = renderToStaticMarkup(<I18nProvider locale={locale}>{node}</I18nProvider>);
  return html
    .replace(/<(li|ul|div)\b[^>]*>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replaceAll('&#x27;', "'")
    .split('\n')
    .map((text) => text.trim())
    .filter((text) => text.includes('1a2b3c4d'));
}
const draft = (action: ReadableDraftAction) => <DraftActionsView actions={[action]} />;

const ROUND: ReadablePoolRound = {
  tournament: 'Longsword Open',
  round: 2,
  teams: false,
  pools: [{ number: 5, name: 'Pool 5', size: 6, tier: null }],
  poolsGone: [],
  placedBoutsGone: 0,
  dutiesGone: 0,
  newBoutsWithoutTime: 0,
  renumbers: false,
};
const DRAW: Extract<ReadableDraftAction, { kind: 'draw_pool_round' }> = {
  ...ROUND,
  kind: 'draw_pool_round',
  goOn: [ERASED, { name: 'Tom Roux' }],
  goOnLower: [],
  how: 'balanced',
  keepMetApart: false,
  keepClubsApart: false,
  prepared: true,
  again: false,
  told: false,
  mayMoveReferees: false,
};
const LEVELS = [
  { number: 5, name: 'Pool 5', size: 6, tier: 'upper' as const },
  { number: 6, name: 'Pool 6', size: 6, tier: 'lower' as const },
];
const REPORT: DraftReport = {
  done: [],
  skipped: [{ name: MARKER, reason: 'withdrawn' }],
  notSaved: [{ name: MARKER, club: 'Lyon AMHE' }],
  noPlace: [MARKER],
  withoutProfile: [MARKER],
  unmatchable: [MARKER],
};

/** Each view of a draft that names people, and what it says of the erased one, in EN then in FR. */
const VIEWS: ReadonlyArray<[view: string, node: ReactNode, en: string[], fr: string[]]> = [
  [
    'one referee assigned',
    draft({
      kind: 'assign_referee',
      referee: ERASED,
      role: { name: 'Table' },
      pool: { number: 2, tournament: 'Longsword Open' },
    }),
    ['Assign Removed profile 1a2b3c4d as Table to Pool 2 of Longsword Open'],
    ['Affecter Profil supprimé 1a2b3c4d comme Table à Poule 2 de Longsword Open'],
  ],
  [
    'people registered',
    draft({
      kind: 'register',
      tournament: 'Longsword Open',
      entrants: [{ ...ERASED, seed: 3, seedTaken: true }],
      skipped: [{ ...ERASED, reason: 'waitlist' }],
      placesLeft: null,
      poolsMade: false,
      bracketMade: false,
    }),
    [
      'Register 1 person in Longsword Open: Removed profile 1a2b3c4d (seed 3)',
      'Same seed as somebody already in the Tournament: Removed profile 1a2b3c4d',
      'On the waiting list, not moved: Removed profile 1a2b3c4d',
    ],
    [
      'Inscrire 1 personne dans Longsword Open : Profil supprimé 1a2b3c4d (tête de série 3)',
      "Même tête de série qu'une personne déjà dans le tournoi : Profil supprimé 1a2b3c4d",
      "Sur la liste d'attente, sans changement : Profil supprimé 1a2b3c4d",
    ],
  ],
  [
    'people taken out of a Tournament',
    draft({
      kind: 'unregister',
      tournament: 'Longsword Open',
      entrants: [{ ...ERASED, bouts: 2 }],
      bouts: 2,
    }),
    ['Take 1 person out of Longsword Open: Removed profile 1a2b3c4d (2 bouts)'],
    ['Désinscrire 1 personne de Longsword Open : Profil supprimé 1a2b3c4d (2 combats)'],
  ],
  [
    'the report of a list of people',
    <PeopleReportLines key="report" report={REPORT} />,
    [
      'Withdrawn, not put back: Removed profile 1a2b3c4d',
      'No place was left for: Removed profile 1a2b3c4d',
      'Could not be saved, ask for them again in a new draft: Removed profile 1a2b3c4d (Lyon AMHE)',
      'Added without a fighter profile: Removed profile 1a2b3c4d',
      'No club, HEMA Ratings number or email address, so nothing links the results of one Event to the next: Removed profile 1a2b3c4d',
    ],
    [
      'Retrait du tournoi, sans changement : Profil supprimé 1a2b3c4d',
      "Il n'y avait plus de place pour : Profil supprimé 1a2b3c4d",
      "Échec de l'enregistrement, à redemander dans un nouveau brouillon : Profil supprimé 1a2b3c4d (Lyon AMHE)",
      'Ajout sans profil de combattant : Profil supprimé 1a2b3c4d',
      "Sans club, numéro HEMA Ratings ni adresse e-mail, donc rien ne relie les résultats d'un événement au suivant : Profil supprimé 1a2b3c4d",
    ],
  ],
  [
    'who goes on in a pool round',
    draft(DRAW),
    ['Who goes on, best first: Removed profile 1a2b3c4d, Tom Roux'],
    ["Passent, dans l'ordre du classement : Profil supprimé 1a2b3c4d, Tom Roux"],
  ],
  [
    'who goes on in a pool round of two levels',
    draft({ ...DRAW, pools: LEVELS, goOnLower: [ERASED] }),
    [
      'Into the Upper level, best first: Removed profile 1a2b3c4d, Tom Roux',
      'Removed profile 1a2b3c4d is alone in the Lower level: no Pool and no bout',
    ],
    [
      "Au niveau supérieur, dans l'ordre du classement : Profil supprimé 1a2b3c4d, Tom Roux",
      'Au niveau inférieur, sans poule ni combat : Profil supprimé 1a2b3c4d',
    ],
  ],
  [
    'the referee list',
    draft({
      kind: 'update_referees',
      changes: [
        {
          ...ERASED,
          added: true,
          rolesHeld: ['Table'],
          roles: ['Déclarant'],
          days: { before: [], after: [{ date: '2026-03-15' }], dutiesOutside: 1 },
        },
      ],
      off: [{ ...ERASED, duties: 0 }],
      unchanged: [ERASED],
    }),
    [
      'Removed profile 1a2b3c4d comes onto the referee list',
      'Removed profile 1a2b3c4d has these roles from an earlier time on the list: Table',
      'Removed profile 1a2b3c4d gets the roles: Déclarant',
      'Days of Removed profile 1a2b3c4d: every day → Sun 15 Mar',
      '1 assignment of Removed profile 1a2b3c4d is outside the new days. It stays until you change it.',
      'Removed profile 1a2b3c4d leaves the referee list',
      'On the referee list already, as asked: Removed profile 1a2b3c4d',
    ],
    [
      'Profil supprimé 1a2b3c4d entre dans la liste des arbitres',
      'Profil supprimé 1a2b3c4d a déjà ces rôles, d’un précédent passage dans la liste : Table',
      'Profil supprimé 1a2b3c4d reçoit les rôles : Déclarant',
      'Jours de Profil supprimé 1a2b3c4d : tous les jours → dim. 15 mars',
      '1 affectation de Profil supprimé 1a2b3c4d est hors des nouveaux jours. Elle reste jusqu’à ce que vous la changiez.',
      'Profil supprimé 1a2b3c4d quitte la liste des arbitres',
      'Déjà dans la liste des arbitres, comme demandé : Profil supprimé 1a2b3c4d',
    ],
  ],
  [
    'the referees of a Pool',
    draft({
      kind: 'set_pool_crew',
      tournament: 'Longsword Open',
      pool: 'Pool 3',
      places: [
        {
          role: 'Table',
          referee: ERASED,
          leaving: [{ ...ERASED, bouts: 1 }],
          own: [{ bout: 'LSW-P3-M01', keeps: [ERASED] }],
          nobodyOn: [],
          warnings: [{ code: 'rest', label: 'Sabre · Pool 1', words: 'as Claude reads it' }],
        },
      ],
      unchanged: [{ role: 'Assesseur', referee: ERASED }],
    }),
    [
      'Table: Removed profile 1a2b3c4d',
      'Table: who goes: Removed profile 1a2b3c4d (1 bout)',
      'Table: Removed profile 1a2b3c4d fights in LSW-P3-M01, which stays with Removed profile 1a2b3c4d',
      'Table: to confirm for Removed profile 1a2b3c4d: no rest since another duty (Sabre · Pool 1). Applying this draft confirms it.',
      'So already: Assesseur: Removed profile 1a2b3c4d',
    ],
    [
      'Table : Profil supprimé 1a2b3c4d',
      'Table : qui part : Profil supprimé 1a2b3c4d (1 assaut)',
      'Table : Profil supprimé 1a2b3c4d combat dans LSW-P3-M01, qui reste à Profil supprimé 1a2b3c4d',
      'Table : à confirmer pour Profil supprimé 1a2b3c4d : sans repos depuis un autre arbitrage (Sabre · Pool 1). Appliquer ce brouillon le confirme.',
      'Déjà ainsi : Assesseur : Profil supprimé 1a2b3c4d',
    ],
  ],
  [
    'the report of the referees of a Pool',
    <CrewReportLines
      key="crew"
      crew={{
        set: [{ role: 'Table', referee: { name: MARKER } }],
        notSet: [{ role: 'Assesseur', referee: { name: MARKER } }],
      }}
    />,
    [
      'Referees set: Table: Removed profile 1a2b3c4d',
      'Not set. Ask for them again in a new draft: Assesseur: Removed profile 1a2b3c4d',
    ],
    [
      'Arbitres désignés : Table : Profil supprimé 1a2b3c4d',
      'Non désigné. Redemandez dans un nouveau brouillon : Assesseur : Profil supprimé 1a2b3c4d',
    ],
  ],
  [
    'a plan of auto-assign',
    draft({
      kind: 'auto_assign_referees',
      timezone: 'Europe/Paris',
      units: [
        {
          unit: 'Longsword Open · Pool 3',
          start: null,
          places: [
            {
              place: 'Table',
              roles: [],
              takes: [{ ...ERASED, role: 'Déclarant', bouts: ['LSW-P3-M01'] }],
              leaves: [ERASED],
            },
          ],
        },
      ],
      unitsAsTheyAre: 0,
      keptByHand: 0,
      startedUnits: 0,
    }),
    [
      'Table: Removed profile 1a2b3c4d as Déclarant on LSW-P3-M01',
      'Table: who goes: Removed profile 1a2b3c4d',
    ],
    [
      'Table : Profil supprimé 1a2b3c4d en Déclarant sur LSW-P3-M01',
      'Table : qui part : Profil supprimé 1a2b3c4d',
    ],
  ],
  [
    'a lock of the referees',
    draft({
      kind: 'lock_referee_plan',
      duties: 1,
      referees: 1,
      told: [ERASED],
      notTold: [{ ...ERASED, why: 'no_account' }],
      dutiesNotPublic: 0,
      emptyPlaces: 0,
      impossible: [
        {
          ...ERASED,
          unit: 'Longsword Open · Pool 3',
          role: 'Table',
          started: false,
          reasons: [{ code: 'outside_availability', label: '', words: 'as Claude reads it' }],
        },
      ],
    }),
    [
      'Sent anyway: Removed profile 1a2b3c4d, Table in Longsword Open · Pool 3: outside their declared availability.',
      'Who gets the lock message: Removed profile 1a2b3c4d',
      'No message, because they have no account: Removed profile 1a2b3c4d',
    ],
    [
      'Envoyé quand même : Profil supprimé 1a2b3c4d, Table dans Longsword Open · Pool 3 : hors de ses disponibilités déclarées.',
      'Qui reçoit le message de verrouillage : Profil supprimé 1a2b3c4d',
      'Pas de message, faute de compte : Profil supprimé 1a2b3c4d',
    ],
  ],
];

describe.each(VIEWS)('an erased person in %s', (_view, node, en, fr) => {
  it('is said in EN and in FR', () => {
    expect(linesOf('en', node)).toEqual(en);
    expect(linesOf('fr', node)).toEqual(fr);
  });
});

/** A name somebody typed for a thing: it stands as it is, whatever it looks like. */
describe('a name that is not a person’s', () => {
  it('is never translated: a team that goes on', () => {
    expect(linesOf('fr', draft({ ...DRAW, teams: true }))).toEqual([
      `Passent, dans l'ordre du classement : ${MARKER}, Tom Roux`,
    ]);
  });

  it('is never translated: a Club beside a name, a new Club, a piste', () => {
    const people = [{ name: 'Tom Roux', club: MARKER, hasEmail: false }];
    const add = draft({
      kind: 'add_people',
      people,
      skipped: [],
      newClubs: [{ name: MARKER }],
      knownClubs: [],
    });
    expect(linesOf('fr', add)).toEqual([
      `Ajouter 1 personne à l'événement : Tom Roux (${MARKER})`,
      `Nouveau club à vérifier : ${MARKER}`,
    ]);
    const pistes = draft({ kind: 'create_lices', pistes: [{ name: MARKER, color: null }] });
    expect(linesOf('fr', pistes)).toEqual([expect.stringContaining(MARKER)]);
  });
});
