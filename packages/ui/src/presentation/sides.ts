/**
 * What the scenes draw of the two sides. Pure.
 *
 * The scoreboard's own data is there at the press: the name, the school, the photo. The
 * presentation's answer only adds to it (the text, the numbers, the past meetings, and where the name
 * breaks), so nothing that the hall already reads changes when it lands.
 */
import type { PresentedFighter } from '@myclash/types/presentation';
import type { DisplayMatch } from '../types/match-events';
import { legibleOn, sideStyle } from '../utils/side-color';
import { nameSizeOf, splitName, type NameSize } from './name-size';
import {
  comparisonLinesOf,
  soloNumbersOf,
  type ComparisonLine,
  type SoloNumber,
} from './presentation-lines';
import type { ShownPresentation } from './read-memory';

export type SideColor = 'red' | 'blue';

export interface DrawnSide {
  color: SideColor;
  /** Empty when the Fighter has no first name: the scenes then draw one line. */
  given: string;
  family: string;
  size: NameSize;
  photoUrl: string | null;
  club: { name: string; logoUrl: string | null } | null;
  text: string | null;
  numbers: SoloNumber[];
  /** The side's colour as the organiser set it, legible on the stage. */
  tint: string;
}

export interface DrawnPresentation {
  red: DrawnSide;
  blue: DrawnSide;
  lines: ComparisonLine[];
  met: ShownPresentation['met'];
}

/** `keepSplit`: the name was drawn before its two parts were known. Its lines stay as they are. */
export function drawnOf(
  match: DisplayMatch,
  names: Record<SideColor, string>,
  answer: ShownPresentation | null,
  keepSplit: boolean,
): DrawnPresentation {
  const fighters = { red: fighterOf(answer?.red), blue: fighterOf(answer?.blue) };
  const side = (color: SideColor): DrawnSide => {
    const fighter = fighters[color];
    const [given, family] =
      fighter && !keepSplit
        ? [fighter.givenName.trim(), fighter.familyName.trim()]
        : splitName(names[color]);
    return {
      color,
      given,
      family,
      size: nameSizeOf(given, family),
      photoUrl: match[`${color}FighterPhotoUrl`] ?? null,
      club: match[`${color}Club`] ?? null,
      text: fighter?.text ?? null,
      numbers: fighter ? soloNumbersOf(fighter) : [],
      tint: legibleOn(sideStyle(match.scoringConfig, color).border, 'dark'),
    };
  };
  const { red, blue } = fighters;
  return {
    red: side('red'),
    blue: side('blue'),
    lines: red && blue ? comparisonLinesOf(red, blue) : [],
    met: answer?.met ?? null,
  };
}

const fighterOf = (side?: ShownPresentation['red']): PresentedFighter | null =>
  side?.kind === 'fighter' ? side : null;

/** The two names of one short line ("Anna 2 · Chloé 1"): the first names, unless they say too little. */
export function shortNamesOf(left: DrawnSide, right: DrawnSide): [string, string] {
  const full = (side: DrawnSide) => `${side.given} ${side.family}`.trim();
  if (left.given && right.given && left.given !== right.given) return [left.given, right.given];
  return [full(left), full(right)];
}
