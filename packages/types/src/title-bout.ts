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
  // The winners' side is the slot's side A (red), as for the server (`grandFinalEndsBracket`). Not "who
  // won the winners' final": an organiser may have put somebody else in that place since.
  const owed = reset !== null && grandFinal !== null && resolveMatchWinner(grandFinal) === 'blue';
  return owed ? null : grandFinal;
}
