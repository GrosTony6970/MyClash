/**
 * When does the TV ask what to say of the two sides, and which answer does it draw? Pure:
 * `use-presentation.ts` asks and keeps the time.
 *
 * The first answer can take several seconds, so the TV asks as soon as it holds a bout that can be
 * presented, long before the first press, and not at each press.
 */
import type { Presentation, PresentationStep } from '@myclash/types/presentation';
import type { DisplayMatch } from '../types/match-events';

/** The two sides on the screen, in one bout. The names are in the key: a corrected name asks again. */
export interface Pair {
  key: string;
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
>;

/** Null for a bout that is not presented, or that does not wait for its start: nothing is asked. */
export function pairOf(match: PairSource): Pair | null {
  if (!match.presentable || match.status !== 'scheduled') return null;
  const { id, redSideId, blueSideId, redFighterName: red, blueFighterName: blue } = match;
  return { key: JSON.stringify([id, redSideId, blueSideId, red, blue]), red, blue };
}

export type ShownPresentation = Extract<Presentation, { shown: true }>;

export interface ReadMemory {
  pair: Pair | null;
  step: PresentationStep | null;
  /** The number of the question that is out, or the last one that was. A new number asks. */
  ask: number;
  /** The last answer, and the pair it is about. */
  held: { key: string; presentation: ShownPresentation } | null;
  /** The answer is old: the first step asks again. */
  outdated: boolean;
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
  outdated: false,
  late: null,
};

/** The memory after this paint: the same object when neither the pair nor the step changed. */
export function advanceRead(
  memory: ReadMemory,
  { pair, step }: Pick<ReadMemory, 'pair' | 'step'>,
): ReadMemory {
  const otherPair = pair?.key !== memory.pair?.key;
  if (!otherPair && step === memory.step) return memory;
  const starts = memory.step === null && step !== null;
  const asks = pair !== null && (otherPair || (starts && memory.outdated));
  return {
    ...memory,
    pair,
    step,
    ask: asks ? memory.ask + 1 : memory.ask,
    outdated: asks ? false : memory.outdated,
    late: null,
  };
}

/** The answer to an older question says nothing any more, and neither does one about other sides. */
export function landRead(memory: ReadMemory, ask: number, presentation: Presentation): ReadMemory {
  const { pair, step, held } = memory;
  if (ask !== memory.ask || pair === null) return memory;
  if (!presentation.shown || !isAbout(presentation, pair)) return memory;
  return {
    ...memory,
    held: { key: pair.key, presentation },
    late: held?.key === pair.key ? memory.late : step,
  };
}

/** No id is on the wire. The server names a side as the scoreboard's own read does (`sideLabel`). */
function isAbout({ red, blue }: ShownPresentation, pair: Pair): boolean {
  const nameOf = (side: ShownPresentation['red']) =>
    side.kind === 'team' ? side.name : `${side.givenName} ${side.familyName}`.trim();
  return nameOf(red) === pair.red && nameOf(blue) === pair.blue;
}

/** The answer to this question had its time. */
export function outdateRead(memory: ReadMemory, ask: number): ReadMemory {
  return ask === memory.ask ? { ...memory, outdated: true } : memory;
}

/** This question got no answer: ask again. */
export function retryRead(memory: ReadMemory, ask: number): ReadMemory {
  return ask === memory.ask ? { ...memory, ask: ask + 1 } : memory;
}

/** What may be drawn of the sides on the screen now: never the numbers of a side that left. */
export function heldAnswer({ pair, held }: ReadMemory): ShownPresentation | null {
  return pair !== null && held?.key === pair.key ? held.presentation : null;
}
