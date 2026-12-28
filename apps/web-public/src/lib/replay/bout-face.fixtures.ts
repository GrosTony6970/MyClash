/** Finished bouts of each kind that a picture tells, and their pictures, for the tests of their words and of their drawing. */
import { messages } from '@myclash/i18n';
import { messages as publicMessages } from '@myclash/i18n/public';
import { createTranslator, type Locale } from '@myclash/i18n/runtime';
import type { CardFace } from '../picture/card-face';
import { boutFaceOf, type BoutPlace } from './bout-face';
import { bout, LEA, series, THREE_DUELS } from './bouts.fixtures';

export const NAMES = { red: 'Léa Fontaine', blue: 'Marc Petit' };
/** As the API sends it: more than a picture reads, and its page hands over the whole of it. */
const PLACE = {
  matchLabel: 'SF1',
  roundCode: 'LSW-SF1',
  roundToken: 'SF',
  phaseType: 'single_elim',
  poolName: '',
  tournamentName: 'Longsword Open',
  tournamentSlug: 'longsword-open',
  liceName: 'Piste 1',
  weapon: 'Longsword',
  eventName: 'Open des Deux Rives',
};
type Fought = ReturnType<typeof bout>;
interface On {
  locale?: Locale;
  names?: typeof NAMES;
  place?: Partial<BoutPlace>;
}

/** `say` holds the words of the late part alone, and `t` the public site's: a key asked of the wrong one is missing. */
export const faceIn = (
  [fought, rounds]: Fought,
  { locale = 'en', names = NAMES, place = {} }: On = {},
) =>
  boutFaceOf(
    fought,
    rounds,
    names,
    { ...PLACE, ...place },
    createTranslator({ replay: messages[locale].replay }),
    createTranslator(publicMessages[locale]),
  );

export function face(fought: Fought, on?: On): CardFace {
  const made = faceIn(fought, on);
  if (!made) throw new Error('no picture');
  return made;
}

/** Red wins the first six duels, blue the others; the extra one, when there is one, nobody fought. */
export const manyDuels = (count: number, extra: boolean) =>
  series(
    Array.from({ length: count + (extra ? 1 : 0) }, (_, at) => {
      if (at < 6) return ['r2', [2, 0], 'red'] as const;
      if (at === count) return ['', [0, 0], 'blue', 'duel_lost'] as const;
      return ['b1', [0, 1], 'blue'] as const;
    }),
    { plan: { ...THREE_DUELS, rounds: count, extra } },
  );

export const BOUTS = {
  comeback: bout('b2 r1 b1 b2 r1 r2 x r1 b1 r2', [7, 6]),
  lastHit: bout('r1 b1 r1 b1 r1', [3, 2]),
  leadChanges: bout('r1 b2 r2 b2 r2 r1', [6, 4]),
  ahead: bout('r2 b1 r1 r2 b1 r2', [7, 2]),
  sevenNil: bout('r2 r1 r2 r2', [7, 0]),
  draw: bout('b2 r1 r2 b1', [3, 3]),
  doubles: bout('x x x', [0, 0]),
  /** Lost the first round, won the two others. */
  rounds: series([
    ['b1 b1', [0, 2], 'blue'],
    ['r1 b1 r1', [2, 1], 'red'],
    ['r1 x r2', [3, 0], 'red'],
  ]),
  /** All three are fought, and the winner lost the last one. */
  lastDuelLost: series(
    [
      ['r2 b1', [2, 1], 'red'],
      ['r1 r1', [2, 0], 'red'],
      ['b2 r1', [1, 2], 'blue'],
    ],
    { plan: { ...THREE_DUELS, extra: false } },
  ),
  tenDuels: manyDuels(10, false),
  elevenDuels: manyDuels(10, true),
  givenUp: bout('r2 b1', [2, 1], { endReason: 'black_card' }),
  forfeit: bout('r2 b1', [2, 1], { endReason: 'forfeit' }),
  lowerScore: bout('b2 r1', [1, 2], { winnerSideId: LEA }),
};
