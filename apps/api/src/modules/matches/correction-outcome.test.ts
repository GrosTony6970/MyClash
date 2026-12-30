import { describe, expect, it } from 'vitest';
import { correctionOutcome, type CorrectionInput } from './correction-outcome';

type Over = Omit<Partial<CorrectionInput>, 'bout'> & { bout?: Partial<CorrectionInput['bout']> };

/** A bout Red won 5-4 when the time ran out, on an over Event, feeding nothing. */
function input(over: Over = {}): CorrectionInput {
  const { bout, ...rest } = over;
  return {
    bout: {
      status: 'completed',
      winnerSideId: 'red',
      endReason: 'time_limit',
      redSideId: 'red',
      blueSideId: 'blue',
      redScore: 5,
      blueScore: 4,
      ...bout,
    },
    score: { redScore: 3, blueScore: 4 },
    engine: { isOver: false },
    staysFinished: true,
    laterBoutFought: false,
    drawAllowed: false,
    scoreCorrected: false,
    ...rest,
  };
}

const capReached = (winner: string | null, reason = 'first_to_points') => ({
  isOver: true as const,
  reason,
  winnerSideId: winner,
});

describe('correctionOutcome — an over Event', () => {
  it('the winner follows the score, and the bout stays finished (ruling 225)', () => {
    expect(correctionOutcome(input())).toEqual({
      kind: 'redecide',
      winnerSideId: 'blue',
      endReason: 'time_limit',
    });
  });

  it('a correction that leaves the same leader moves only the score', () => {
    expect(correctionOutcome(input({ score: { redScore: 5, blueScore: 3 } }))).toEqual({
      kind: 'unchanged',
    });
  });

  it('a cap bout that falls below the cap is decided by who leads', () => {
    const fell = input({
      bout: { endReason: 'first_to_points', redScore: 7, blueScore: 6 },
      score: { redScore: 5, blueScore: 6 },
    });
    expect(correctionOutcome(fell)).toEqual({
      kind: 'redecide',
      winnerSideId: 'blue',
      endReason: 'time_limit',
    });
  });

  it('a cap bout that falls below the cap with the same leader keeps its result', () => {
    const fell = input({
      bout: { endReason: 'first_to_points', redScore: 7, blueScore: 5 },
      score: { redScore: 6, blueScore: 5 },
    });
    expect(correctionOutcome(fell)).toEqual({ kind: 'unchanged' });
  });

  it('takes the engine at its word while the cap or the ceiling still ends the bout', () => {
    const other = input({
      bout: { endReason: 'first_to_points', redScore: 7, blueScore: 5 },
      score: { redScore: 5, blueScore: 7 },
      engine: capReached('blue'),
    });
    expect(correctionOutcome(other)).toEqual({
      kind: 'redecide',
      winnerSideId: 'blue',
      endReason: 'first_to_points',
    });
  });

  it('a voided double under a double loss gives the bout back to its leader', () => {
    const doubleLoss = input({
      bout: { winnerSideId: null, endReason: 'max_doubles', redScore: 0, blueScore: 0 },
      score: { redScore: 2, blueScore: 1 },
    });
    expect(correctionOutcome(doubleLoss)).toEqual({
      kind: 'redecide',
      winnerSideId: 'red',
      endReason: 'time_limit',
    });
  });

  it('names the leader when a correction breaks a draw the clock stored', () => {
    // A `time_limit` bout with no winner is a draw, whatever its board: the
    // stored result decides, never the score (spec 2026-11-27-bout-result-is-stored).
    // A correction that puts Red ahead gives Red the bout.
    const drawn = input({
      bout: { winnerSideId: null },
      score: { redScore: 5, blueScore: 3 },
    });
    expect(correctionOutcome(drawn)).toEqual({
      kind: 'redecide',
      winnerSideId: 'red',
      endReason: 'time_limit',
    });
  });

  it('a bout the clock ended as a draw stores its reason, and follows a correction', () => {
    const drawn = input({
      bout: { winnerSideId: null, endReason: 'time_limit', redScore: 3, blueScore: 3 },
      score: { redScore: 3, blueScore: 2 },
    });
    expect(correctionOutcome(drawn)).toEqual({
      kind: 'redecide',
      winnerSideId: 'red',
      endReason: 'time_limit',
    });
  });

  it('a level bout with no reason is no longer guessed to be the clock’s draw', () => {
    // The clock stores `time_limit` on a draw it ends: a bout with no reason was
    // finished some other way, so the score must not take its result back.
    const noReason = input({
      bout: { winnerSideId: null, endReason: null, redScore: 3, blueScore: 3 },
      score: { redScore: 3, blueScore: 2 },
    });
    expect(correctionOutcome(noReason)).toEqual({ kind: 'unchanged' });
  });

  it('a result recorded by hand with no reason is not a draw the clock ended', () => {
    const byHand = input({ bout: { winnerSideId: 'red', endReason: null } });
    expect(correctionOutcome(byHand)).toEqual({ kind: 'unchanged' });
  });

  it.each<string | null>(['forfeit', 'black_card', 'rounds_spent', 'a_reason_added_later', null])(
    'never takes back a bout that ended for %s',
    (endReason) => {
      expect(correctionOutcome(input({ bout: { endReason } }))).toEqual({ kind: 'unchanged' });
    },
  );

  it('refuses whole when a later bout was fought from the result (ruling 226)', () => {
    expect(correctionOutcome(input({ laterBoutFought: true }))).toEqual({
      kind: 'refuse',
      code: 'correction_later_bout_fought',
    });
  });

  it('a later fought bout does not refuse a correction that keeps the result', () => {
    const same = input({ laterBoutFought: true, score: { redScore: 5, blueScore: 3 } });
    expect(correctionOutcome(same)).toEqual({ kind: 'unchanged' });
  });

  it('a level board is a draw where the rules allow one (ruling 227)', () => {
    const level = input({ score: { redScore: 4, blueScore: 4 }, drawAllowed: true });
    expect(correctionOutcome(level)).toEqual({
      kind: 'redecide',
      winnerSideId: null,
      endReason: 'time_limit',
    });
  });

  it('a level board is refused whole where the rules ask for a remedy', () => {
    expect(correctionOutcome(input({ score: { redScore: 4, blueScore: 4 } }))).toEqual({
      kind: 'refuse',
      code: 'correction_leaves_bout_level',
    });
  });

  it('a draw the doubles ceiling decides needs no draw step', () => {
    const ceiling = input({
      score: { redScore: 0, blueScore: 0 },
      engine: capReached(null, 'max_doubles_draw'),
    });
    expect(correctionOutcome(ceiling)).toEqual({
      kind: 'redecide',
      winnerSideId: null,
      endReason: 'max_doubles_draw',
    });
  });
});

describe('correctionOutcome — a running Event', () => {
  it('a Swiss bout with a later round drawn cannot reopen, so its winner follows (228)', () => {
    // The caller says so through `staysFinished`: the default of this fixture.
    expect(correctionOutcome(input({ staysFinished: true })).kind).toBe('redecide');
  });

  it('a bout that is not completed is left to the recompute', () => {
    expect(correctionOutcome(input({ staysFinished: false, bout: { status: 'paused' } }))).toEqual({
      kind: 'unchanged',
    });
  });

  it('a bout that is no longer over goes back to the referee, as before', () => {
    expect(correctionOutcome(input({ staysFinished: false }))).toEqual({ kind: 'reopen' });
  });

  it('goes back to the referee even when the same fighter still leads', () => {
    const same = input({ staysFinished: false, score: { redScore: 5, blueScore: 3 } });
    expect(correctionOutcome(same)).toEqual({ kind: 'reopen' });
  });

  it('a forfeited bout that is no longer over still goes back, as before', () => {
    const forfeit = input({ staysFinished: false, bout: { endReason: 'forfeit' } });
    expect(correctionOutcome(forfeit)).toEqual({ kind: 'reopen' });
  });

  it('refuses whole when the result would change and a later bout was fought', () => {
    expect(correctionOutcome(input({ staysFinished: false, laterBoutFought: true }))).toEqual({
      kind: 'refuse',
      code: 'correction_later_bout_fought',
    });
  });

  it('keeps the old path when a later bout was fought and the result stands', () => {
    const same = input({
      staysFinished: false,
      laterBoutFought: true,
      score: { redScore: 5, blueScore: 3 },
    });
    expect(correctionOutcome(same)).toEqual({ kind: 'reopen' });
  });

  it('a bout still over with another result names it at once (ruling 229)', () => {
    const other = input({
      staysFinished: false,
      bout: { endReason: 'first_to_points', redScore: 7, blueScore: 5 },
      score: { redScore: 5, blueScore: 7 },
      engine: capReached('blue'),
    });
    expect(correctionOutcome(other)).toEqual({
      kind: 'redecide',
      winnerSideId: 'blue',
      endReason: 'first_to_points',
    });
  });

  it('a forfeited bout the cap still ends keeps its winner', () => {
    const forfeit = input({
      staysFinished: false,
      bout: { endReason: 'forfeit' },
      engine: capReached('blue'),
    });
    expect(correctionOutcome(forfeit)).toEqual({ kind: 'unchanged' });
  });
});

describe('correctionOutcome — a bout a team out ended (survivor; ruling 1297)', () => {
  /** Lyon (red) was out: Paris (blue) won team_out 14-15. The void of Paris's last hit follows. */
  const teamOut = (score: { redScore: number; blueScore: number }, over: Over = {}) =>
    input({
      bout: { endReason: 'team_out', winnerSideId: 'blue', redScore: 14, blueScore: 15 },
      score,
      ...over,
    });

  it('(a) a running Event, a later bout fought: a void that hands the lead to Lyon is refused', () => {
    const handed = teamOut(
      { redScore: 14, blueScore: 13 },
      { staysFinished: false, laterBoutFought: true },
    );
    expect(correctionOutcome(handed)).toEqual({
      kind: 'refuse',
      code: 'correction_later_bout_fought',
    });
  });

  it('(b) an over Event: the board decides, and Lyon, the team that was out, wins time_limit', () => {
    expect(correctionOutcome(teamOut({ redScore: 14, blueScore: 13 }))).toEqual({
      kind: 'redecide',
      winnerSideId: 'red',
      endReason: 'time_limit',
    });
  });

  it("(b') a level board in a Pool is a draw", () => {
    const level = teamOut({ redScore: 14, blueScore: 14 }, { drawAllowed: true });
    expect(correctionOutcome(level)).toEqual({
      kind: 'redecide',
      winnerSideId: null,
      endReason: 'time_limit',
    });
  });

  it("(b') a level board in a bracket is refused", () => {
    expect(correctionOutcome(teamOut({ redScore: 14, blueScore: 14 }))).toEqual({
      kind: 'refuse',
      code: 'correction_leaves_bout_level',
    });
  });
});

/** Ruling 2057: the head referee said what the score is, and time is up either way. */
describe('correctionOutcome — a score correction on a running Event', () => {
  const corrected = (over: Over = {}) =>
    correctionOutcome(input({ staysFinished: false, scoreCorrected: true, ...over }));

  it('gives a bout ended on time its new winner, where a hit hands it back', () => {
    expect(corrected()).toEqual({
      kind: 'redecide',
      winnerSideId: 'blue',
      endReason: 'time_limit',
    });
    expect(corrected({ score: { redScore: 5, blueScore: 3 } })).toEqual({ kind: 'unchanged' });
  });

  it('is a draw where one is allowed, and goes back to the table where none is', () => {
    const level = { score: { redScore: 4, blueScore: 4 } };
    expect(corrected({ ...level, drawAllowed: true })).toEqual({
      kind: 'redecide',
      winnerSideId: null,
      endReason: 'time_limit',
    });
    expect(corrected(level)).toEqual({ kind: 'reopen' });
  });

  it('hands back a bout that did not end on time, and refuses over a later fought bout', () => {
    expect(corrected({ bout: { endReason: 'first_to_points' } })).toEqual({ kind: 'reopen' });
    expect(corrected({ laterBoutFought: true })).toEqual({
      kind: 'refuse',
      code: 'correction_later_bout_fought',
    });
  });
});
