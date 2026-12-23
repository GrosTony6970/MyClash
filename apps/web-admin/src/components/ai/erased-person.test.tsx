import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { DraftReport, ReadableDraftAction, ReadablePoolRound } from '@myclash/types';
import { I18nProvider } from '@/i18n/I18nProvider';
import { DraftActionsView } from './DraftActionsView';
import { PeopleReportLines } from './PeopleDraftLines';
import { CrewReportLines } from './RefereeDraftLines';

/**
 * An erased person in Claude's drafts (rulings 1067, 1086). MyClash stores "Anonym. 1a2b3c4d" for their
 * name, one for every language: each line of a draft that names them prints it as it is stored.
 */
type Locale = 'en' | 'fr';
const MARKER = 'Anonym. 1a2b3c4d';
const ERASED = { name: MARKER };

/** The lines that name the erased person. */
function linesNaming(locale: Locale, node: ReactNode): string[] {
  const html = renderToStaticMarkup(<I18nProvider locale={locale}>{node}</I18nProvider>);
  return html
    .replace(/<(li|ul|div)\b[^>]*>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .split('\n')
    .filter((text) => text.includes(MARKER));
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

/** Each view of a draft that names people, and how many of its lines name the erased one. */
const VIEWS: ReadonlyArray<[view: string, node: ReactNode, lines: number]> = [
  [
    'one referee assigned',
    draft({
      kind: 'assign_referee',
      referee: ERASED,
      role: { name: 'Table' },
      pool: { number: 2, tournament: 'Longsword Open' },
    }),
    1,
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
    3,
  ],
  [
    'people taken out of a Tournament',
    draft({
      kind: 'unregister',
      tournament: 'Longsword Open',
      entrants: [{ ...ERASED, bouts: 2 }],
      bouts: 2,
    }),
    1,
  ],
  ['the report of a list of people', <PeopleReportLines key="report" report={REPORT} />, 5],
  ['who goes on in a pool round', draft(DRAW), 1],
  [
    'who goes on in a pool round of two levels',
    draft({ ...DRAW, pools: LEVELS, goOnLower: [ERASED] }),
    2,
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
    7,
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
    5,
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
    2,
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
    2,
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
    3,
  ],
];

describe.each(VIEWS)('an erased person in %s', (_view, node, count) => {
  it.each(['en', 'fr'] as const)('is named as stored in %s', (locale) => {
    expect(linesNaming(locale, node)).toHaveLength(count);
  });
});
