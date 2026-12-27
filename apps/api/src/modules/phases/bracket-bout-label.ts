/**
 * What a bracket bout's `match_number_label` holds: `F` for the bout that decides gold, `BRONZE` for
 * the one that decides bronze, and its place in the round for every other.
 *
 * It is the one fact a scoreboard, the pad and the clock have of a bout beside its phase, and
 * `isMedalMatchLabel` (`@myclash/rules`) reads it: the Finals rules and the referee's pay follow from it.
 * The schedule reads no label: it calls "finals" the last round that has a bout (`isFinalsMatch`), which is
 * another bout when a losers bracket plays for bronze. A bracket used to label every bout with its place, so the final was "1"
 * and was fought and paid under the bracket's rules (ruling 44 named it, engines R1 built it).
 *
 * Nobody reads the label itself: the code on the screens makes `M1` of it (`formatRoundCode`).
 *
 * Pure: no I/O.
 */

/** What says which round decides a medal: the generated bracket, or the settings stored with its phase. */
export interface MedalRounds {
  /** Single elimination: the round of the final and of the bronze match. */
  rounds?: number;
  wbRounds?: number;
  lbRounds?: number;
  secondChanceTarget?: 'gold' | 'bronze';
  bronzeMatch?: boolean;
}

export const GOLD_LABEL = 'F';
export const BRONZE_LABEL = 'BRONZE';

export function bracketBoutLabel(
  phaseType: string,
  medals: MedalRounds,
  slot: { round: number; position: number },
): string {
  const place = String(slot.position);
  if (phaseType !== 'double_elim') {
    // The bronze match sits beside the final, in the second place of its round.
    if (slot.round !== medals.rounds) return place;
    return slot.position === 1 ? GOLD_LABEL : BRONZE_LABEL;
  }
  const { wbRounds = 0, lbRounds = 0 } = medals;
  // The losers bracket plays for bronze: the winners final decides gold, its own last round bronze.
  if (medals.secondChanceTarget === 'bronze') {
    if (slot.round === wbRounds) return GOLD_LABEL;
    const isBronze = medals.bronzeMatch !== false && slot.round === wbRounds + lbRounds;
    return isBronze ? BRONZE_LABEL : place;
  }
  // The grand final, and its reset.
  return slot.round > wbRounds + lbRounds ? GOLD_LABEL : place;
}
