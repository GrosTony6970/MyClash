import { winnerColorFrom } from '@myclash/rules/pad';

/**
 * Which side won a match — the one owner of that question.
 *
 * The rule, stated once so no surface has to re-derive it: the winner comes
 * from the recorded winner (`winner_registration_id`, or `winner_team_id` for a
 * team bout), never from comparing the scores. A forfeit, a
 * walkover, or a `referee_decision` override can award a bout to the fighter
 * who is BEHIND on points — awarding a bout on the lower score is the canonical
 * reason explicit scores exist at all — and a draw has equal scores with no
 * winner. Nine display surfaces used to compare the two numbers instead, and
 * each of them bolded, badged or crowned the wrong fighter in exactly those
 * cases.
 *
 * No stored winner is no winner: a draw, or a loss for both. There used to be a
 * score fallback, for bouts the clock completed with no winner; every path that
 * finishes a bout now stores its result, and the fallback named the leader of a
 * bout the doubles limit had called a draw (spec 2026-11-27-bout-result-is-stored,
 * ruling 1009). A stored winner matching NEITHER side means the caller handed
 * over a mismatched pairing: no winner.
 *
 * THE RULE ITSELF LIVES IN `@myclash/rules` as `winnerColorFrom`, so the
 * standings tables and a fighter's own record read the same answer. What stays
 * here is the status guard and this signature. It comes through the `/pad`
 * door: the root barrel would ship the whole competition core to every page of
 * every app.
 *
 * Pure: no React, no I/O.
 */
export function resolveMatchWinner(input: {
  status: string;
  // Required keys, each of them nullable: a caller names all three side ids. With optional keys a
  // caller that passed a whole object still compiled after a rename, found no recorded winner and
  // read a draw in silence, uncrowning a forfeit winner.
  winnerSideId: string | null | undefined;
  redSideId: string | null | undefined;
  blueSideId: string | null | undefined;
}): 'red' | 'blue' | null {
  if (input.status !== 'completed') return null;
  return winnerColorFrom({
    winnerSideId: input.winnerSideId,
    redSideId: input.redSideId,
    blueSideId: input.blueSideId,
  });
}
