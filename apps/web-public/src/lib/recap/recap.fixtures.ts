// A recap of the "Open des Deux Rives" as the server answers it, for the tests of `lib/recap` and `lib/picture`. Invented people.
import { messages } from '@myclash/i18n';
import { messages as publicMessages } from '@myclash/i18n/public';
import { createTranslator, type Locale } from '@myclash/i18n/runtime';
import type {
  RecapAnswer,
  RecapCard,
  RecapDid,
  RecapPlace,
  RecapScoreLine,
  RecapStage,
} from '@myclash/types/recap';
import type { CardFace } from '../picture/card-face';
import { facesOf } from './card-face';

export type ReadyRecap = Extract<RecapAnswer, { ready: true }>;
export type CardOf<Kind extends RecapCard['kind']> = Extract<RecapCard, { kind: Kind }>;

/** Saturday 12 December 2026, 10:30 in Paris. */
export const SATURDAY = '2026-12-12T09:30:00Z';

export const stage = (over: Partial<RecapStage> = {}): RecapStage => ({
  token: null,
  pool: null,
  bronze: false,
  ...over,
});

export const place = (over: Partial<RecapPlace> = {}): RecapPlace => ({
  tournament: 'Longsword Open',
  weapon: 'Longsword',
  team: null,
  place: 12,
  of: 42,
  reached: stage({ token: 'R16' }),
  ...over,
});

type Hit = [side: 'red' | 'blue', delta: number];
/** 7–2 under a deductive afterblow: the deltas come netted from the server. */
const HITS: Hit[] = [
  ['red', 2],
  ['blue', 1],
  ['red', 1],
  ['red', 2],
  ['blue', 1],
  ['red', 2],
];

const occurredAt = (sequence: number) => `2026-12-12T09:3${sequence}:00Z`;

const DRAW = { kind: 'draw' } as const;
const SUDDEN_DEATH = { kind: 'sudden_death' } as const;

export const scoreLine = (over: Partial<RecapScoreLine> = {}): RecapScoreLine => ({
  exchanges: HITS.map(([scoringSide, scoreDelta], at) => ({
    sequence: at + 1,
    type: at === 2 ? 'afterblow' : 'clean',
    occurredAt: occurredAt(at),
    clockTimeMs: (at + 1) * 12_000,
    scoringSide,
    scoreDelta,
    defenderDelta: null,
  })),
  penalties: [],
  corrections: [],
  matchFormat: {
    pointCap: 7,
    scoringDirection: 'normal',
    timerMode: 'countdown',
    timeLimitsSeconds: { pool: 180, bracket: 180, finals: 180 },
    softClockLimitSeconds: 0,
    maxDoubleHits: null,
    maxDoubleHitOutcome: 'double_loss_zero_scores',
    bestOf: { pool: 1, bracket: 1, finals: 1 },
    levelAtTime: { pool: [DRAW], bracket: [SUDDEN_DEATH], finals: [SUDDEN_DEATH] },
    scoringUnit: 'points',
    venuesPerRound: { pool: 1, bracket: 1, finals: 1 },
    stopWhenDecided: false,
  },
  phaseType: 'pool',
  endReason: 'point_cap',
  ...over,
});

export const bestWin = (over: Partial<CardOf<'bestWin'>> = {}): CardOf<'bestWin'> => ({
  kind: 'bestWin',
  weapon: 'Longsword',
  team: null,
  hers: 7,
  other: 2,
  stage: stage({ pool: 'Pool 3' }),
  at: SATURDAY,
  line: scoreLine(),
  ...over,
});

/** One card of each kind, with everything it can say. */
export const EVERY_CARD: { [Kind in RecapCard['kind']]: CardOf<Kind> } = {
  places: {
    kind: 'places',
    best: place(),
    others: [place({ tournament: 'Sabre Open', place: 21, of: 30 })],
  },
  bestWin: bestWin(),
  crew: { kind: 'crew', piste: 30, table: 10, bouts: 34, pistes: 4 },
  taught: { kind: 'taught', titles: ['Binding at the crossguard', 'First steps'], people: 14 },
  workshops: {
    kind: 'workshops',
    workshops: [
      { title: 'Binding at the crossguard', instructors: ['Iris Morel', 'Paul Girard'] },
      { title: 'Dussack, first steps', instructors: [] },
    ],
  },
  teammates: {
    kind: 'teammates',
    team: 'Les Cèdres',
    names: ['Marc Petit', 'Hugo Blanc', 'Tom Mercier', 'Paul Girard'],
  },
  winsInARow: { kind: 'winsInARow', wins: 4, bouts: 7 },
  points: { kind: 'points', points: 29, bouts: 7, fastestMs: 4_000 },
  peopleMet: {
    kind: 'peopleMet',
    opponents: 7,
    firstTime: 5,
    clubs: [
      { name: 'Lames du Rhône', met: 3 },
      { name: 'Cercle de la Halle', met: 2 },
    ],
  },
  timeAtPiste: { kind: 'timeAtPiste', ms: 310 * 60_000 },
  medalBouts: {
    kind: 'medalBouts',
    bouts: [{ medal: 'final', weapon: 'Longsword', at: '2026-12-13T15:40:00Z' }],
  },
  thankYou: { kind: 'thankYou', fighters: 61 },
  practice: { kind: 'practice', ms: 210 * 60_000, others: 28 },
};

const DID_NOTHING: RecapDid = { bouts: 0, weapons: [], crewBouts: 0, followed: 0, taught: 0 };

export const recapOf = (
  cards: RecapCard[],
  over: {
    event?: Partial<ReadyRecap['event']>;
    person?: Partial<ReadyRecap['person']>;
    did?: Partial<RecapDid>;
  } = {},
): ReadyRecap => ({
  ready: true,
  event: {
    name: 'Open des Deux Rives',
    startDate: '2026-12-12',
    endDate: '2026-12-13',
    timezone: 'Europe/Paris',
    ...over.event,
  },
  person: {
    givenName: 'Léa',
    familyName: 'Fontaine',
    club: 'Lames du Rhône',
    photoUrl: null,
    ...over.person,
  },
  did: { ...DID_NOTHING, bouts: 7, weapons: ['Longsword'], ...over.did },
  cards,
});

/**
 * The faces of an answer. `say` holds the recap's words alone, and `t` the public site's, as on the page: a key
 * asked of the wrong one is missing.
 */
export const facesIn = (answer: ReadyRecap, locale: Locale = 'en'): CardFace[] =>
  facesOf(
    answer,
    createTranslator({ recap: messages[locale].recap }),
    createTranslator(publicMessages[locale]),
    locale,
  );

export const faceOf = (card: RecapCard, locale: Locale = 'en'): CardFace =>
  facesIn(recapOf([card]), locale)[1]!;

/** Every string of a face but its `alt`. */
export const stringsOf = ({ kicker, big, suffix, sentence, detail, rows, foot }: CardFace) => [
  ...kicker.split('\n'),
  big + suffix,
  sentence,
  detail,
  ...rows.flatMap(({ left, right }) => [left, right]),
  ...foot.left,
  foot.right,
];
