/**
 * What a correction does to a bout that is already finished.
 *
 * A void, a restored void, an edit or a voided card moves the score of a
 * completed bout. The score is derived, so it always follows. The RESULT was
 * not: `winner_registration_id` was written once, on the way into `completed`,
 * and the only way back was a reopen that an over Event always refuses and a
 * fought later bout refuses too. The refusal was swallowed, so the sheet read
 * 3-4 beside a winner on 3 (rulings 225 to 229).
 *
 * One owner, asked twice: by the doors BEFORE they write (a refusal must leave
 * nothing behind, and there is no transaction), and by the recompute after.
 *
 * Pure. The caller reads the bout, the Event and the bracket; this decides.
 */
import { boutOutcomes, leadingColor } from '@myclash/rulesets';

export type CorrectionRefusalCode =
  | 'correction_later_bout_fought'
  | 'correction_leaves_bout_level'
  /** A best-of series: the change takes a closed round from its winner (ruling 247). */
  | 'correction_changes_closed_round';

export type CorrectionOutcome =
  /** Not completed, or the result stands: only the score moves. */
  | { kind: 'unchanged' }
  /** A running Event's bout is no longer over: it goes back to the referee. */
  | { kind: 'reopen' }
  /** The bout stays finished and names its result again. */
  | { kind: 'redecide'; winnerSideId: string | null; endReason: string }
  | { kind: 'refuse'; code: CorrectionRefusalCode };

export interface CorrectionInput {
  /** The bout as it is stored, before the correction. */
  bout: {
    status: string;
    winnerSideId: string | null;
    endReason: string | null;
    redSideId: string | null;
    blueSideId: string | null;
    redScore: number;
    blueScore: number;
  };
  /** The score once the correction is in. */
  score: { redScore: number; blueScore: number };
  /** What the ruleset says about that score: the cap, the doubles ceiling. */
  engine: { isOver: false } | { isOver: true; reason: string; winnerSideId: string | null };
  /**
   * Nobody will end this bout again: the Event is over (completed or archived),
   * or a later Swiss round was already drawn, which refuses a reopen.
   */
  staysFinished: boolean;
  /** A bout this one feeds has been fought with the stored result. */
  laterBoutFought: boolean;
  /** The Tournament's own rules let this bout end level. */
  drawAllowed: boolean;
  /**
   * A score correction moved the score, not a hit or a card (ruling 2057): the head referee said
   * what the score is, so a bout that ended on time names its result again at once.
   */
  scoreCorrected: boolean;
}

/**
 * The end reasons a correction may decide again: the ones the engine and the
 * clock write from the board. Named one by one ON PURPOSE. A forfeit, a black
 * card or a spent series awards the bout for a reason the score does not
 * hold, so the score must never take it back, and a reason added later stays
 * out until somebody places it here. A bout with no reason at all is left
 * alone too. A level bout the clock ended as a draw stores `time_limit`
 * (`timeLimitResult`); it used to store nothing, and this file guessed it back
 * from a level board with no winner. A team out under survivor is the board's
 * too (ruling 1297): once no team is out, the bout goes back to its referee while
 * it can still be ended again; once nobody can end it again (`staysFinished`),
 * its leader wins `time_limit`, even the team that was out, as when the clock
 * runs out.
 */
const DECIDED_ON_THE_BOARD: readonly string[] = [
  'first_to_points',
  'venue_limit',
  'team_out',
  'time_limit',
  'max_doubles',
  'max_doubles_draw',
  'max_doubles_result_stands',
];

/**
 * Whether the sheet no longer holds the end the ruleset gave a finished bout: its last double voided,
 * the score still 0-0. Never for `time_limit`: the clock ended that bout, and the sheet does not say so.
 */
export function endNoLongerHeld(
  storedReason: string | null,
  engine: { isOver: boolean; reason: string | null },
): boolean {
  if (storedReason === 'time_limit' || !DECIDED_ON_THE_BOARD.includes(storedReason ?? '')) {
    return false;
  }
  return !engine.isOver || engine.reason !== storedReason;
}

export function correctionOutcome(input: CorrectionInput): CorrectionOutcome {
  const { bout, score, engine, staysFinished, laterBoutFought, drawAllowed, scoreCorrected } =
    input;
  if (bout.status !== 'completed') return { kind: 'unchanged' };

  // What a running Event has always done with a bout the engine no longer
  // ends: hand it back. An over Event has nobody to hand it to.
  // Unless a score correction leaves the clock's own end with an answer (ruling 2057): somebody
  // leads, or the bout may end level. Time is up either way, and there is nothing to fight on for.
  const leader = leadingColor(score);
  const correctedAfterTime = scoreCorrected && bout.endReason === 'time_limit';
  const timeStillDecides = correctedAfterTime && (leader !== null || drawAllowed);
  const backToTheReferee = !staysFinished && !engine.isOver && !timeStillDecides;

  if (!DECIDED_ON_THE_BOARD.includes(bout.endReason ?? '')) {
    return backToTheReferee ? { kind: 'reopen' } : { kind: 'unchanged' };
  }

  // Decided as the End button decides: the engine's own answer while its end
  // condition holds, else whoever leads, and nobody when the board is level.
  const winnerSideId = engine.isOver
    ? engine.winnerSideId
    : leader === 'red'
      ? bout.redSideId
      : leader === 'blue'
        ? bout.blueSideId
        : null;
  // A score correction to the cap keeps `time_limit`: this column alone says that time ran out, and
  // taking the correction back must give the bout to its first winner, not to the referee.
  const endReason = engine.isOver && !correctedAfterTime ? engine.reason : 'time_limit';

  const before = boutOutcomes(bout);
  const after = boutOutcomes({ ...bout, ...score, winnerSideId, endReason });
  const changes = before.red !== after.red || before.blue !== after.blue;

  if (changes && laterBoutFought) return { kind: 'refuse', code: 'correction_later_bout_fought' };
  if (backToTheReferee) return { kind: 'reopen' };
  if (!changes) return { kind: 'unchanged' };
  if (!engine.isOver && leader === null && !drawAllowed) {
    return { kind: 'refuse', code: 'correction_leaves_bout_level' };
  }
  return { kind: 'redecide', winnerSideId, endReason };
}
