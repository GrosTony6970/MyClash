import { resolveMatchWinner } from '@myclash/types';
import type { BracketSlotData } from './types';

/**
 * What can change on a bracket board, as ids for `useArrivals`: a name on a side of a card, and a
 * winner. An id that is new since the last paint is a name that arrives or a bout that got its
 * winner. The one owner of the format of these ids.
 */
type Side = 'red' | 'blue';

type AdvanceSlot = Pick<
  BracketSlotData,
  | 'id'
  | 'redSideId'
  | 'blueSideId'
  | 'redFighterName'
  | 'blueFighterName'
  | 'status'
  | 'winnerSideId'
>;

/** The movements of one `MatchCard`. */
export interface CardMoves {
  slideRed: boolean;
  slideBlue: boolean;
  stampRed: boolean;
  stampBlue: boolean;
}

/** With the side's id: a replacement is another key. */
const nameKey = (slot: AdvanceSlot, side: Side) =>
  `${slot.id}:${side}:${side === 'red' ? slot.redSideId : slot.blueSideId}`;
const winKey = (slot: AdvanceSlot, side: Side) => `${slot.id}:win:${side}`;

/**
 * Which bracket the board shows: a bracket made again, or another Tournament's, holds other slots.
 * Whatever the order, because the public read does not promise one inside a round.
 */
export function bracketIdentity(slots: readonly { id: string }[]): string {
  return slots.map((slot) => slot.id).sort()[0] ?? '';
}

/**
 * The keys of the board. The winner is the one that the card shows: recorded, of a bout that is over,
 * on a side that has a name.
 */
export function advanceKeys(slots: readonly AdvanceSlot[]): string[] {
  return slots.flatMap((slot) => {
    const winner = resolveMatchWinner(slot);
    const keysOf = (side: Side, name: string | null) => {
      if (name === null) return [];
      return winner === side ? [nameKey(slot, side), winKey(slot, side)] : [nameKey(slot, side)];
    };
    return [...keysOf('red', slot.redFighterName), ...keysOf('blue', slot.blueFighterName)];
  });
}

/** What moves on this card, given the keys that are new on the board. */
export function cardMoves(slot: AdvanceSlot, fresh: ReadonlySet<string>): CardMoves {
  return {
    slideRed: fresh.has(nameKey(slot, 'red')),
    slideBlue: fresh.has(nameKey(slot, 'blue')),
    stampRed: fresh.has(winKey(slot, 'red')),
    stampBlue: fresh.has(winKey(slot, 'blue')),
  };
}
