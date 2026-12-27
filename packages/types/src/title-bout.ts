/**
 * The bout that decides gold and silver in a double elimination whose losers' side plays for the title.
 *
 * With "Grand final reset" on, the bracket holds one more slot after the grand final. It is fought only
 * when the losers' side wins the grand final: until then that winner is no champion. Read as "a reset
 * not over is a reset not needed", it put a gold medal on the podium with the last bout still to come.
 * One owner, for the final ranking and the podium of both apps. Pure.
 */
import type { BracketSlotWire } from './bracket-side';
import { resolveMatchWinner } from './match-winner';

type TitleSlot = Pick<
  BracketSlotWire,
  'round' | 'position' | 'status' | 'redSideId' | 'blueSideId' | 'winnerSideId'
>;

/** The side key of a bout's winner; null while it has none. */
function winnerIdOf(slot: TitleSlot | null): string | null {
  const side = slot && resolveMatchWinner(slot);
  return side === 'red' ? slot!.redSideId : side === 'blue' ? slot!.blueSideId : null;
}

/** Null while the title is not decided by one bout: nothing fought yet, or a reset owed. */
export function titleBout<S extends TitleSlot>(
  slots: readonly S[],
  shape: { wbRounds?: number | null; lbRounds?: number | null },
): S | null {
  const at = (round: number) =>
    slots.find((slot) => slot.round === round && slot.position === 1) ?? null;
  const wbRounds = shape.wbRounds ?? 0;
  const grandFinalRound = wbRounds + (shape.lbRounds ?? 0) + 1;
  const [grandFinal, reset] = [at(grandFinalRound), at(grandFinalRound + 1)];
  if (reset?.status === 'completed') return reset;
  // Who came through the winners' side won its final. Unknown, the grand final stands as it is.
  const unbeaten = winnerIdOf(at(wbRounds));
  const winner = winnerIdOf(grandFinal);
  const owed = reset !== null && winner !== null && unbeaten !== null && winner !== unbeaten;
  return owed ? null : grandFinal;
}
