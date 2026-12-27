/**
 * What the scenes draw of the two sides. Pure.
 *
 * The scoreboard's own data is there at the press: the name, the school, the photo. The
 * presentation's answer only adds to it (the text, the numbers, the past meetings, and where the name
 * breaks), so nothing that the hall already reads changes when it lands.
 */
import type { PresentedFighter, PresentedTeam } from '@myclash/types/presentation';
import type { DisplayMatch } from '../types/match-events';
import { legibleOn, sideStyle } from '../utils/side-color';
import { initialsOf, nameSizeOf, splitName, teamNameSizeOf, type NameSize } from './name-size';
import {
  comparisonLinesOf,
  soloNumbersOf,
  type ComparisonLine,
  type SoloNumber,
} from './presentation-lines';
import type { ShownPresentation } from './read-memory';
import {
  drawnMembersOf,
  membersFaceToFace,
  type DrawnMember,
  type FacingMembers,
} from './team-members';

export type SideColor = 'red' | 'blue';

export interface DrawnSide {
  color: SideColor;
  /** Empty for a team, and when the Fighter has no first name: the scenes then draw one line. */
  given: string;
  /** A team's whole name. */
  family: string;
  size: NameSize;
  initials: string;
  /** A team's logo. */
  photoUrl: string | null;
  /** The team's, for the chip before its name. A Fighter's side has none. */
  colour: string | null;
  club: { name: string; logoUrl: string | null } | null;
  text: string | null;
  numbers: SoloNumber[];
  /** A team's Fighters, by number. Null: the side is a Fighter. */
  members: DrawnMember[] | null;
  /** The side's colour as the organiser set it, legible on the stage. */
  tint: string;
}

export interface DrawnPresentation {
  red: DrawnSide;
  blue: DrawnSide;
  lines: ComparisonLine[];
  /** Two teams number by number. Empty for two Fighters. */
  members: FacingMembers[];
  met: ShownPresentation['met'];
}

/** `keepSplit`: the name was drawn before its two parts were known. Its lines stay as they are. */
export function drawnOf(
  match: DisplayMatch,
  names: Record<SideColor, string>,
  answer: ShownPresentation | null,
  keepSplit: boolean,
): DrawnPresentation {
  const side = (color: SideColor): DrawnSide => {
    const said = answer?.[color] ?? null;
    const drawn =
      match[`${color}Team`] != null || said?.kind === 'team'
        ? teamOf(match, color, names[color], said?.kind === 'team' ? said : null, keepSplit)
        : fighterOf(match, color, names[color], said?.kind === 'fighter' ? said : null, keepSplit);
    return {
      color,
      ...drawn,
      numbers: said ? soloNumbersOf(said) : [],
      tint: legibleOn(sideStyle(match.scoringConfig, color).border, 'dark'),
    };
  };
  const [red, blue] = [side('red'), side('blue')];
  return {
    red,
    blue,
    lines: answer ? comparisonLinesOf(answer.red, answer.blue) : [],
    members: membersFaceToFace(red.members ?? [], blue.members ?? []),
    met: answer?.met ?? null,
  };
}

/** What a Fighter and a team have each in their own way. */
type OwnPart = Omit<DrawnSide, 'color' | 'numbers' | 'tint'>;

function fighterOf(
  match: DisplayMatch,
  color: SideColor,
  name: string,
  said: PresentedFighter | null,
  keepSplit: boolean,
): OwnPart {
  const [given, family] =
    said && !keepSplit ? [said.givenName.trim(), said.familyName.trim()] : splitName(name);
  return {
    given,
    family,
    size: nameSizeOf(given, family),
    initials: initialsOf(given, family),
    photoUrl: match[`${color}FighterPhotoUrl`] ?? null,
    colour: null,
    club: match[`${color}Club`] ?? null,
    text: said?.text ?? null,
    members: null,
  };
}

/** No club and no text (rulings 1827, 1838). The initials are the scoreboard's: of its first two words. */
function teamOf(
  match: DisplayMatch,
  color: SideColor,
  name: string,
  said: PresentedTeam | null,
  keepSplit: boolean,
): OwnPart {
  return {
    given: '',
    family: name,
    size: teamNameSizeOf(name),
    initials: initialsOf(...splitName(name)),
    photoUrl: match[`${color}LogoUrl`],
    colour: match[`${color}Colour`],
    club: null,
    text: null,
    members: drawnMembersOf(match[`${color}Team`], said, keepSplit),
  };
}

/** The two names of one short line ("Anna 2 · Chloé 1"): the first names, unless they say too little. */
export function shortNamesOf(left: DrawnSide, right: DrawnSide): [string, string] {
  const full = (side: DrawnSide) => `${side.given} ${side.family}`.trim();
  if (left.given && right.given && left.given !== right.given) return [left.given, right.given];
  return [full(left), full(right)];
}
