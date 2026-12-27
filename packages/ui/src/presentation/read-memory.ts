/**
 * When does the TV ask what to say of the two sides, and which answer does it draw? Pure:
 * `use-presentation.ts` asks and keeps the time.
 *
 * The first answer can take several seconds, so the TV asks as soon as it holds a bout that can be
 * presented, long before the first press, and not at each press.
 *
 * The text is another matter. The organiser may have hidden it since, so the hall sees only one that was
 * asked for after the presentation started, and it is asked for again while a step is on the screen.
 */
import type { Presentation, PresentationStep } from '@myclash/types/presentation';
import type { DisplayMatch } from '../types/match-events';
import { holdersOf } from './team-members';

/** The two sides on the screen, in one bout. The names are in the key: a corrected name asks again. */
export interface Pair {
  key: string;
  /**
   * Who holds which number in two teams. Not in the key: when one Fighter is replaced, the TV asks for
   * the new one, and what is held of the others stays. Null: two Fighters, or a roster not read.
   */
  roster: string | null;
  red: string | null;
  blue: string | null;
}

type PairSource = Pick<
  DisplayMatch,
  | 'id'
  | 'status'
  | 'presentable'
  | 'redSideId'
  | 'blueSideId'
  | 'redFighterName'
  | 'blueFighterName'
  | 'redTeam'
  | 'blueTeam'
>;

/** Null for a bout that is not presented, or that does not wait for its start: nothing is asked. */
export function pairOf(match: PairSource): Pair | null {
  if (!match.presentable || match.status !== 'scheduled') return null;
  const { id, redSideId, blueSideId, redFighterName: red, blueFighterName: blue } = match;
  const [redTeam, blueTeam] = [holdersOf(match.redTeam), holdersOf(match.blueTeam)];
  return {
    key: JSON.stringify([id, redSideId, blueSideId, red, blue]),
    roster: redTeam && blueTeam && JSON.stringify([redTeam, blueTeam]),
    red,
    blue,
  };
}

export type ShownPresentation = Extract<Presentation, { shown: true }>;

export interface ReadMemory {
  pair: Pair | null;
  step: PresentationStep | null;
  /** The number of the question that is out, or the last one that was. A new number asks. */
  ask: number;
  /** The last answer, and the pair it is about. */
  held: { key: string; presentation: ShownPresentation } | null;
  /** The last question that got its answer. */
  answered: number;
  /** The question is for the text: the hall reads the rest of the last answer, and that stays. */
  textOnly: boolean;
  /** The answer to such a question came at this step: what it brings plays no movement. */
  still: boolean;
  /**
   * The step that was on the screen when the first answer about this pair landed. The hall is reading
   * it: what comes in is added, and nothing that is there changes its place.
   */
  late: PresentationStep | null;
}

export const NO_READ: ReadMemory = {
  pair: null,
  step: null,
  ask: 0,
  held: null,
  answered: 0,
  textOnly: false,
  still: false,
  late: null,
};

/** The memory after this paint: the same object when neither the pair nor the step changed. */
export function advanceRead(
  memory: ReadMemory,
  { pair: read, step }: Pick<ReadMemory, 'pair' | 'step'>,
): ReadMemory {
  const otherPair = read?.key !== memory.pair?.key;
  // A read that says nothing of the roster does not say that somebody left.
  const pair = !otherPair && read?.roster === null ? memory.pair : read;
  const changed = otherPair || pair?.roster !== memory.pair?.roster;
  if (!changed && step === memory.step) return memory;
  const starts = memory.step === null && step !== null;
  const asks = pair !== null && (changed || starts);
  const moved = otherPair || step !== memory.step;
  return {
    ...memory,
    pair,
    step,
    ask: asks ? memory.ask + 1 : memory.ask,
    textOnly: asks ? false : memory.textOnly,
    held: otherPair || starts ? withTextOf(memory.held, null) : memory.held,
    still: moved ? false : memory.still,
    late: moved ? null : memory.late,
  };
}

/** The answer to an older question says nothing any more, and neither does one about other sides. */
export function landRead(memory: ReadMemory, ask: number, presentation: Presentation): ReadMemory {
  const { pair, step, held } = memory;
  if (ask !== memory.ask || pair === null) return memory;
  const answered = { ...memory, answered: ask };
  if (!presentation.shown || !isAbout(presentation, pair)) {
    // It does not say that the text on the screen may stay: the organiser may have hidden it.
    return memory.textOnly ? { ...answered, held: withTextOf(held, null) } : answered;
  }
  const again = held?.key === pair.key;
  if (again && memory.textOnly) {
    return { ...answered, held: withTextOf(held, presentation), still: true };
  }
  return {
    ...answered,
    held: { key: pair.key, presentation },
    late: again ? memory.late : step,
  };
}

/** What is held, with the two texts of this answer; with no answer, without a text. */
function withTextOf(held: ReadMemory['held'], fresh: ShownPresentation | null): ReadMemory['held'] {
  if (held === null) return null;
  const side = (color: 'red' | 'blue') => {
    const was = held.presentation[color];
    const said = fresh?.[color];
    if (was.kind === 'team') return was;
    return { ...was, text: said?.kind === 'fighter' ? said.text : null };
  };
  return {
    ...held,
    presentation: { ...held.presentation, red: side('red'), blue: side('blue') },
  };
}

/** No id is on the wire. The server names a side as the scoreboard's own read does (`sideLabel`). */
function isAbout({ red, blue }: ShownPresentation, pair: Pair): boolean {
  const nameOf = (side: ShownPresentation['red']) =>
    side.kind === 'team' ? side.name : `${side.givenName} ${side.familyName}`.trim();
  return nameOf(red) === pair.red && nameOf(blue) === pair.blue;
}

/**
 * Time to ask for the text again: a step is on the screen, and this question has its answer. A team has
 * no text.
 */
export function rereadText(memory: ReadMemory, ask: number): ReadMemory {
  const { pair, step, held, answered } = memory;
  if (pair === null || step === null || ask !== memory.ask || ask !== answered) return memory;
  if (held?.presentation.red.kind === 'team') return memory;
  return { ...memory, ask: ask + 1, textOnly: true };
}

/** This question got no answer: ask again. */
export function retryRead(memory: ReadMemory, ask: number): ReadMemory {
  return ask === memory.ask ? { ...memory, ask: ask + 1 } : memory;
}

/** What may be drawn of the sides on the screen now: never the numbers of a side that left. */
export function heldAnswer({ pair, held }: ReadMemory): ShownPresentation | null {
  return pair !== null && held?.key === pair.key ? held.presentation : null;
}
