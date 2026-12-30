import { describe, expect, it } from 'vitest';
import { filtersFor, selectsFor, writesTo } from '../../common/testing/supabase-chain';
import {
  BOUT,
  hit,
  OVER_EVENT,
  phase,
  RULES,
  RUNNING_EVENT,
  setup,
  storedBout,
} from './scoring.service.corrections.fixtures';
import { asScoreRow } from './score-rows';

/**
 * The head referee comes to the table: "credit red 2 points" (rulings 2054 and 2057). A score
 * correction counts in the score of the bout, as a card's points do, and nowhere as a hit. On a bout
 * that ended on time, the side that now leads wins at once.
 */
const correction = (points: number, side = 'blue', over: Record<string, unknown> = {}) => ({
  id: `c-${side}-${points}`,
  match_id: BOUT,
  registration_id: side,
  team_id: null,
  points,
  round_number: 1,
  voided: false,
  ...over,
});
/** Red 5, Blue 4: the sheet of `storedBout`. */
const SHEET = [hit(1, 'red', 3), hit(2, 'red', 2), hit(3, 'blue', 2), hit(4, 'blue', 2)];
const LATER_BOUT_FOUGHT = { ...RUNNING_EVENT, laterBoutFought: true };
const RUNNING = { status: 'running', winner_registration_id: null, end_reason: null };
const BRACKET = { phases: phase('single_elim'), match_number_label: 'QF1' };

const scored = (
  bout: Record<string, unknown>,
  corrections: Record<string, unknown>[],
  {
    sheet = SHEET as Record<string, unknown>[],
    context = RUNNING_EVENT,
    cards = [] as Record<string, unknown>[],
  } = {},
) => setup(storedBout(bout), sheet, context, cards, [], corrections);

const refusal = (code: string) =>
  expect.objectContaining({ response: expect.objectContaining({ code }) });
/** The question a door asks before it writes this new correction. */
const asks = (t: ReturnType<typeof scored>, points: number, side = 'blue') =>
  t.service.assertScoreCorrectionLands(BOUT, {
    addScoreRows: [asScoreRow(correction(points, side))],
  });

describe('a score correction in the score of its bout', () => {
  it('adds and takes points, beside the hits and the cards', async () => {
    const card = {
      id: 'card',
      match_id: BOUT,
      registration_id: 'red',
      score_delta: -1,
      voided: false,
    };
    const t = scored(
      RUNNING,
      [
        correction(2),
        correction(-1, 'red'),
        // Taken back, and another bout's: neither counts.
        correction(9, 'blue', { voided: true }),
        correction(9, 'blue', { match_id: 'm2' }),
      ],
      { cards: [card] },
    );

    await expect(t.service.recomputeCorrectedScore(BOUT)).resolves.toEqual({
      redScore: 3,
      blueScore: 6,
    });
    expect(selectsFor(t.db.from, 'match_score_corrections')).toEqual([
      'id, match_id, points, registration_id, team_id, round_number',
    ]);
    expect(filtersFor(t.db.from, 'match_score_corrections', 'eq')[0]).toEqual(['match_id', BOUT]);
  });

  it('ends the bout when it reaches the cap, as a hit does', async () => {
    const t = scored(RUNNING, [correction(3)]);
    await t.service.recomputeCorrectedScore(BOUT);
    expect(t.written()?.row).toMatchObject({
      status: 'completed',
      winner_registration_id: 'blue',
      end_reason: 'first_to_points',
      blue_score: 7,
    });
  });

  it('counts in its own round only', async () => {
    const rules = structuredClone(RULES);
    rules.ruleset_config.matchFormat.bestOf = { pool: 3, bracket: 3, finals: 3 };
    const inRound2 = hit(5, 'red', 1);
    const t = scored(
      { ...RUNNING, match_rules: rules, current_round: 2, rounds_json: [] },
      [correction(2, 'blue', { round_number: 2 }), correction(6, 'blue', { round_number: 1 })],
      { sheet: [...SHEET, { ...inRound2, round_number: 2 }] },
    );
    await expect(t.service.recomputeCorrectedScore(BOUT)).resolves.toEqual({
      redScore: 1,
      blueScore: 2,
    });
  });

  it('goes to zero with the points when the doubles limit wipes the board; a card stays', async () => {
    const rules = structuredClone(RULES);
    Object.assign(rules.ruleset_config.matchFormat, {
      maxDoubleHits: 1,
      maxDoubleHitOutcome: 'double_loss_zero_scores',
    });
    const double = { ...hit(5, 'red', 1), type: 'double', first_striker_color: null };
    const card = {
      id: 'card',
      match_id: BOUT,
      registration_id: 'red',
      score_delta: -1,
      voided: false,
    };
    const t = scored({ ...RUNNING, match_rules: rules }, [correction(2)], {
      sheet: [...SHEET, { ...double, first_strike_value: null }],
      cards: [card],
    });
    await expect(t.service.recomputeCorrectedScore(BOUT)).resolves.toEqual({
      redScore: -1,
      blueScore: 0,
    });
  });

  it('is a fault when it cannot be read, never "none"', async () => {
    const t = scored(RUNNING, []);
    const from = t.db.from.getMockImplementation()!;
    t.db.from.mockImplementation((table: string) => {
      if (table === 'match_score_corrections') throw new Error('corrections down');
      return from(table);
    });
    await expect(t.service.recomputeCorrectedScore(BOUT)).rejects.toThrow('corrections down');
    expect(writesTo(t.db, 'matches')).toEqual([]);
  });
});

describe('a score correction on a bout that ended on time, 5-4 for Red (ruling 2057)', () => {
  it('gives the bout to the side that now leads, at once, and tells the bracket', async () => {
    const t = scored({}, [correction(2)]);
    await t.service.recomputeCorrectedScore(BOUT);
    expect(t.written()?.row).toMatchObject({
      blue_score: 6,
      winner_registration_id: 'blue',
      end_reason: 'time_limit',
    });
    expect(t.written()?.row).not.toHaveProperty('status');
    expect(t.matchCompletion.onMatchUncompleted).not.toHaveBeenCalled();
    expect(t.matchCompletion.onResultChanged).toHaveBeenCalledTimes(1);
  });

  it('undone, gives it back to the first winner', async () => {
    // The row still says Blue, 5-6; the correction is voided on the sheet.
    const t = scored({ winner_registration_id: 'blue', blue_score: 6 }, [
      correction(2, 'blue', { voided: true }),
    ]);
    await t.service.recomputeCorrectedScore(BOUT);
    expect(t.written()?.row).toMatchObject({ blue_score: 4, winner_registration_id: 'red' });
    expect(t.matchCompletion.onMatchUncompleted).not.toHaveBeenCalled();
  });

  it('to the point cap and taken back, gives it back to the first winner too', async () => {
    const t = scored({}, [correction(3)]);
    await t.service.recomputeCorrectedScore(BOUT);
    const capped = t.written()!.row as Record<string, unknown>;
    expect(capped).toMatchObject({ blue_score: 7, winner_registration_id: 'blue' });
    expect(capped, 'time ran out: the cap did not end it').toMatchObject({
      end_reason: 'time_limit',
    });

    const undone = scored(capped, [correction(3, 'blue', { voided: true })]);
    await undone.service.recomputeCorrectedScore(BOUT);
    expect(undone.written()?.row).toMatchObject({ blue_score: 4, winner_registration_id: 'red' });
    expect(undone.matchCompletion.onMatchUncompleted).not.toHaveBeenCalled();
  });

  it('that cannot be judged yet is a fault, and leaves the score for the next send', async () => {
    const t = scored({}, [correction(2)]);
    t.matchCompletion.resultChangeContext.mockRejectedValueOnce(new Error('bracket down'));
    await expect(t.service.recomputeCorrectedScore(BOUT)).rejects.toThrow('bracket down');
    expect(t.written()).toBeUndefined();
    await t.service.recomputeCorrectedScore(BOUT);
    expect(t.written()?.row).toMatchObject({ blue_score: 6, winner_registration_id: 'blue' });
  });

  it('that leaves it level is a draw where one is allowed', async () => {
    const t = scored({}, [correction(1)]);
    await t.service.recomputeCorrectedScore(BOUT);
    expect(t.written()?.row).toMatchObject({ blue_score: 5, winner_registration_id: null });
    expect(t.matchCompletion.onMatchUncompleted).not.toHaveBeenCalled();
  });

  it('that leaves a bracket bout level puts it back to the table', async () => {
    const t = scored(BRACKET, [correction(1)]);
    await t.service.recomputeCorrectedScore(BOUT);
    expect(t.matchCompletion.onMatchUncompleted).toHaveBeenCalledTimes(1);
    expect(t.written()?.row).toMatchObject({ status: 'paused', winner_registration_id: null });
  });

  it('that changes no result keeps it: sent again, it moves nothing', async () => {
    const t = scored({}, [correction(-1)]);
    await t.service.recomputeCorrectedScore(BOUT);
    expect(t.written()?.row).not.toHaveProperty('winner_registration_id');
    expect(t.matchCompletion.onMatchUncompleted).not.toHaveBeenCalled();
    expect(t.matchCompletion.onResultChanged).not.toHaveBeenCalled();
  });

  it('sent again after the bout was ended for another reason, it reopens nothing', async () => {
    // The score holds the correction already; an old end with no reason is nobody's to judge again.
    const t = scored({ blue_score: 6, winner_registration_id: 'blue', end_reason: null }, [
      correction(2),
    ]);
    await t.service.recomputeCorrectedScore(BOUT);
    expect(t.matchCompletion.onMatchUncompleted).not.toHaveBeenCalled();
    expect(t.written()?.row).not.toHaveProperty('winner_registration_id');
  });

  it('while a cancelled hit still puts the bout back to the table', async () => {
    // Red's 2 is cancelled: 3-4. No correction, so today's rule.
    const t = scored({}, [], { sheet: [SHEET[0]!, SHEET[2]!, SHEET[3]!] });
    await t.service.recomputeMatchScore(BOUT);
    expect(t.matchCompletion.onMatchUncompleted).toHaveBeenCalledTimes(1);
  });

  it('while a bout that ended at the cap, and falls back under it, goes back to the table', async () => {
    const won = { end_reason: 'first_to_points', red_score: 7 };
    const t = scored(won, [correction(-1, 'red')], { sheet: [...SHEET, hit(5, 'red', 2)] });
    await t.service.recomputeCorrectedScore(BOUT);
    expect(t.matchCompletion.onMatchUncompleted).toHaveBeenCalledTimes(1);
  });
});

describe('the question asked before a score correction is written (ruling 226)', () => {
  it('refuses a new winner once a later bout was fought, and takes a score that keeps him', async () => {
    const t = scored({}, [], { context: LATER_BOUT_FOUGHT });
    await expect(asks(t, 2)).rejects.toEqual(refusal('correction_later_bout_fought'));
    await expect(asks(t, -1)).resolves.toBeUndefined();
    expect(t.db.writes).toEqual([]);
  });

  it('asks the same of an undo: the sheet without the correction', async () => {
    const saved = correction(2);
    const t = scored({ winner_registration_id: 'blue', blue_score: 6 }, [saved], {
      context: LATER_BOUT_FOUGHT,
    });
    await expect(
      t.service.assertScoreCorrectionLands(BOUT, { dropScoreRowIds: [saved.id] }),
    ).rejects.toEqual(refusal('correction_later_bout_fought'));
  });

  it('refuses a level bracket bout nobody can end again', async () => {
    const t = scored(BRACKET, [], { context: OVER_EVENT });
    await expect(asks(t, 1)).rejects.toEqual(refusal('correction_leaves_bout_level'));
  });
});
