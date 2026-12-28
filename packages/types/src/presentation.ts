/**
 * Which bouts the table referee can present on the big screen, and the steps of a presentation
 * (rulings 1822, 1823, 1828).
 *
 * "Can this bout be presented?" has one owner, this module: the API asks it, and every screen reads
 * the API's answer. It needs the Tournament's setting and the bout's place, nothing else. The
 * round's name comes from `bracketToken`, as the bout's code does; that name cannot tell a second
 * chance for gold from one for bronze, so the mode is read from the phase's config.
 *
 * Kept off the root barrel (`scripts/check-root-barrel.mjs`): load `@myclash/types/presentation`.
 */
import { bracketToken, roundCodeShapeFromConfig } from './round-code';

/** The Tournament's setting: none, or the first stage that is presented. */
export const PRESENTATION_FROM = ['off', 'finals', 'semis', 'quarters'] as const;
export type PresentationFrom = (typeof PRESENTATION_FROM)[number];

/** Red alone, blue alone, both around the VS, the comparison. */
export type PresentationStep = 1 | 2 | 3 | 4;

/** The stages a setting reaches, the last one of the Tournament first. */
const STAGES = ['finals', 'semis', 'quarters'] as const;
type PresentedStage = (typeof STAGES)[number];

export interface BoutPlace {
  phaseType: string | null;
  /** `bracket_slots.round` and `.position`; null outside a bracket. */
  round: number | null;
  position: number | null;
  /** `phases.config_json`. */
  config: Record<string, unknown> | null;
}

/** The stage of each round name. A losers' round has none here: `lastLosersRound` settles it. */
const SINGLE_ELIM: Record<string, PresentedStage> = { F: 'finals', SF: 'semis', QF: 'quarters' };
const SECOND_CHANCE_FOR_GOLD: Record<string, PresentedStage> = {
  GF: 'finals',
  GFR: 'finals',
  WBF: 'semis',
  WBSF: 'quarters',
};
/** No grand final here: the winners' final gives gold and silver. */
const SECOND_CHANCE_FOR_BRONZE: Record<string, PresentedStage> = {
  WBF: 'finals',
  WBSF: 'semis',
  WBQF: 'quarters',
};

/** The round's token (`bracketToken`); null outside a bracket. */
export function bracketTokenOf({ round, config }: BoutPlace): string | null {
  return bracketToken({
    bracketRound: round,
    bracketSize: bracketSizeOf(config),
    ...roundCodeShapeFromConfig(config),
  });
}

function bracketSizeOf(config: BoutPlace['config']): number | null {
  const size = config?.['bracketSize'] ?? config?.['mainBracketSize'];
  return typeof size === 'number' ? size : null;
}

/** A phase that does not say its mode plays its second chance for gold, as the generator does. */
const playsForBronze = (place: BoutPlace) => place.config?.['secondChanceTarget'] === 'bronze';

const lastLosersRound = (place: BoutPlace) =>
  bracketTokenOf(place) === `LB${String(place.config?.['lbRounds'])}`;

/** The stage a bout belongs to, or null: never presented. */
export function presentedStageOf(place: BoutPlace): PresentedStage | null {
  const token = bracketTokenOf(place);
  if (token === null) return null;
  if (place.phaseType === 'single_elim') return SINGLE_ELIM[token] ?? null;
  if (place.phaseType !== 'double_elim') return null;
  if (playsForBronze(place)) {
    return isBronzeBout(place) ? 'finals' : (SECOND_CHANCE_FOR_BRONZE[token] ?? null);
  }
  // The last losers' bout gives third place: its loser goes no further.
  return lastLosersRound(place) ? 'finals' : (SECOND_CHANCE_FOR_GOLD[token] ?? null);
}

/**
 * Is it the bout for third place? In single elimination, position 2 of the last round, as
 * `extractBronzeMatch` tells it. In a second chance for bronze, the last losers' round, unless the
 * format has no bronze bout: two Fighters are then left there, and their order comes from the Pools.
 */
export function isBronzeBout(place: BoutPlace): boolean {
  if (place.phaseType === 'single_elim')
    return bracketTokenOf(place) === 'F' && place.position === 2;
  return (
    place.phaseType === 'double_elim' &&
    playsForBronze(place) &&
    place.config?.['bronzeMatch'] !== false &&
    lastLosersRound(place)
  );
}

/** The bouts a medal is decided in: the final, and the one for third place. */
export function medalBoutOf(place: BoutPlace): 'final' | 'third' | null {
  if (presentedStageOf(place) !== 'finals') return null;
  // A second chance for gold has no bronze bout: its last losers' round gives third place.
  return isBronzeBout(place) || lastLosersRound(place) ? 'third' : 'final';
}

/**
 * How far a bout is, to tell the furthest of several, in one bracket or in two of different sizes. It is counted
 * from the END: 100 less the rounds left before the final, so every semi-final is 99, the one of 8 and the
 * one of 32. The bouts for a medal are over them all, a play-in is 0, and a bout outside a bracket is under zero.
 */
export function boutDepth(place: BoutPlace): number {
  const medal = medalBoutOf(place);
  if (medal !== null) return medal === 'final' ? 1000 : 999;
  if (place.round === null) return -1;
  if (place.round === 0) return 0;
  const left = roundsLeft(place, place.round);
  // A bracket that does not say its size: behind every other, its later round first.
  return left === null ? 50 + place.round : 100 - left;
}

/** The rounds after this one, up to the final; null when the bracket does not say its size. */
function roundsLeft(place: BoutPlace, round: number): number | null {
  if (place.phaseType !== 'double_elim') {
    const size = bracketSizeOf(place.config);
    // The count of `bracketRoundLabel`: 24 Fighters fight the rounds of 32.
    return size === null || size < 2 ? null : Math.ceil(Math.log2(size)) - round;
  }
  const { wbRounds } = roundCodeShapeFromConfig(place.config);
  if (!wbRounds) return null;
  // With a second chance for gold, the grand final comes after the winners' final.
  const last = playsForBronze(place) ? wbRounds : wbRounds + 1;
  if (round <= wbRounds) return last - round;
  // The losers of the winners' round `entry + k / 2` come into the losers' round k, when k is even. The entry is
  // later than round 1 when only the last ones have a second chance.
  const entry = place.config?.['repechageEntryRound'];
  return last - ((typeof entry === 'number' ? entry : 1) + (round - wbRounds) / 2);
}

/** Each setting holds the stages above it. A setting that is not one of the four offers nothing. */
export function canBePresented(from: unknown, place: BoutPlace): boolean {
  const stage = presentedStageOf(place);
  return stage !== null && STAGES.indexOf(stage) <= STAGES.indexOf(from as PresentedStage);
}

/** A stored or received step; anything else is null. */
export function presentationStepOf(value: unknown): PresentationStep | null {
  return value === 1 || value === 2 || value === 3 || value === 4 ? value : null;
}

/** The small text of a Fighter's own step: one line of typing (rulings 1825, 1835). */
export const PRESENTATION_TEXT_MAX = 80;
const LINE_BREAKS = /[\n\r\u2028\u2029]+/;
/** Half an emoji, left by a cut. Postgres refuses one in JSON, and the whole save with it. */
const LONE_SURROGATES = /\p{Surrogate}/gu;
/** Nothing a hall can see: spaces, zero-width marks, soft hyphens, fillers, the empty Braille cell. */
const INVISIBLE = /^[\s\p{Default_Ignorable_Code_Point}\p{Control}\u2800]*$/u;

/**
 * What is typed, as it is stored: trimmed, with no half emoji, and a text with no visible character is
 * no text (null). 'too_long' past 80, 'line_break' for \n, \r, U+2028 and U+2029. The length is
 * JavaScript's, the one `maxLength` counts: never less than the database's own (0360), so what passes
 * here passes there.
 */
export function presentationTextOf(
  input: string,
): { text: string | null } | { refused: 'too_long' | 'line_break' } {
  const text = input.replace(LONE_SURROGATES, '').trim();
  if (INVISIBLE.test(text)) return { text: null };
  if (text.length > PRESENTATION_TEXT_MAX) return { refused: 'too_long' };
  if (LINE_BREAKS.test(text)) return { refused: 'line_break' };
  return { text };
}

/** What the paste needs of an `<input>`: this package has no DOM. */
interface TextBox {
  value: string;
  selectionStart: number | null;
  selectionEnd: number | null;
  setRangeText(text: string, start: number, end: number, mode: 'end'): void;
}

/**
 * A paste of several lines, on one: each line break becomes a space, and what does not fit is cut,
 * never through an emoji. A browser drops the line break and joins the two words. True when the box was
 * written: the caller then stops the browser's own paste and sends the box's `input` event, as a key
 * press does.
 */
export function pasteOnOneLine(box: TextBox, pasted: string): boolean {
  if (!LINE_BREAKS.test(pasted)) return false;
  const start = box.selectionStart ?? box.value.length;
  const end = box.selectionEnd ?? start;
  const room = PRESENTATION_TEXT_MAX - (box.value.length - (end - start));
  const line = pasted
    .split(LINE_BREAKS)
    .join(' ')
    .slice(0, Math.max(room, 0))
    .replace(LONE_SURROGATES, '');
  box.setRangeText(line, start, end, 'end');
  return true;
}

/** One Fighter of the organiser's list, `GET events/:eventId/presentation-texts`. */
export interface PresentationTextRow {
  personId: string;
  name: string;
  clubName: string | null;
  tournamentNames: string[];
  profileText: string | null;
  /** Kept while it is hidden, so that the organiser finds it again. */
  eventText: string | null;
  source: 'profile' | 'event' | 'hidden';
}

/** What the TV shows: the one rule, for the organiser's list and for the TV's own read. */
export function shownPresentationText(
  row: Pick<PresentationTextRow, 'profileText' | 'eventText' | 'source'>,
): string | null {
  if (row.source === 'hidden') return null;
  return row.source === 'event' ? row.eventText : row.profileText;
}

/** A person as the big screen names one: the name in the two parts it is typed in. */
export interface PresentedPerson {
  /** Empty for a Fighter with no first name. */
  givenName: string;
  familyName: string;
  photoUrl: string | null;
}

/**
 * What the big screen says of a Fighter (ruling 1826). A number is absent when it does not exist: never
 * a zero, never a dash (ruling 1833).
 */
export interface PresentedFighter extends PresentedPerson {
  kind: 'fighter';
  club: { name: string; logoUrl: string | null } | null;
  /** What `shownPresentationText` says. */
  text: string | null;
  /** In this Tournament, Pools and bracket together. */
  boutsWon?: { won: number; fought: number };
  /** For the Tournament's weapon. */
  hemaRank?: number;
  medals?: number;
  /** A whole percent. */
  winRate?: number;
}

/** What the big screen says of a team, its named members in the order of their numbers (1827, 1839). */
export interface PresentedTeam {
  kind: 'team';
  name: string;
  colour: string | null;
  logoUrl: string | null;
  boutsWon?: { won: number; fought: number };
  members: (PresentedPerson & { number: number })[];
}

export type PresentedSide = PresentedFighter | PresentedTeam;

/** `GET matches/:id/presentation`. `shown: false`: this bout is not presented. */
export type Presentation =
  | { shown: false }
  | {
      shown: true;
      red: PresentedSide;
      blue: PresentedSide;
      /** How often the two met, and who won; null when they never did. */
      met: { red: number; blue: number; times: number } | null;
    };
