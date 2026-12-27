import { describe, expect, it } from 'vitest';
import {
  BOUT,
  hit,
  phase,
  RULES,
  RUNNING_EVENT,
  setup,
  storedBout,
} from './scoring.service.corrections.fixtures';

/**
 * A semi-final of a running Event: Léa (red) beat Marc (blue) 5-4 when the time ran out. The answer
 * to her last hit was lost, so the tablet sends it again. Its replay asked the correction's question,
 * which hands back any bout ended on time, changed or not: the semi-final was back in play and
 * Léa's place in the final empty, with nothing changed on the sheet.
 */
const ON_TIME = (stored: object = {}) =>
  storedBout({
    red_registration_id: 'red',
    blue_registration_id: 'blue',
    winner_registration_id: 'red',
    red_score: 5,
    blue_score: 4,
    match_number_label: 'R1M1',
    phases: phase('single_elim'),
    ...stored,
  });
const SHEET = [hit(1, 'red', 3), hit(2, 'blue', 2), hit(3, 'red', 2), hit(4, 'blue', 2)];

describe('ScoringService.recomputeSheetAgain', () => {
  it('a finished bout whose sheet gives the same score keeps its result', async () => {
    const { service, written, matchCompletion } = setup(ON_TIME(), SHEET, RUNNING_EVENT);

    await expect(service.recomputeSheetAgain(BOUT)).resolves.toEqual({ redScore: 5, blueScore: 4 });

    expect(written()?.row).not.toHaveProperty('status');
    expect(matchCompletion.onMatchUncompleted).not.toHaveBeenCalled();
    expect(matchCompletion.onResultChanged).not.toHaveBeenCalled();
  });

  // Three doubles ended it 0-0, a loss for both. One was voided under an override: two of three, the
  // score 0-0 as before, and both kept a loss the sheet no longer gives.
  it('a bout the doubles ended goes back to its referee when a double is gone', async () => {
    const double = (seq: number) => ({
      ...hit(seq, 'red', 0),
      type: 'double',
      first_striker_color: null,
      first_strike_value: null,
    });
    const rules = structuredClone(RULES) as { ruleset_config: { matchFormat: object } };
    Object.assign(rules.ruleset_config.matchFormat, { maxDoubleHits: 3 });
    const bout = ON_TIME({
      match_rules: rules,
      phases: phase('pool'),
      winner_registration_id: null,
      end_reason: 'max_doubles',
      red_score: 0,
      blue_score: 0,
    });
    const three = [double(1), double(2), double(3)];

    const same = setup(bout, three, RUNNING_EVENT);
    await same.service.recomputeSheetAgain(BOUT);
    expect(same.matchCompletion.onMatchUncompleted).not.toHaveBeenCalled();

    const gone = setup(bout, three.slice(1), RUNNING_EVENT);
    await gone.service.recomputeSheetAgain(BOUT);
    expect(gone.matchCompletion.onMatchUncompleted).toHaveBeenCalledTimes(1);
  });

  // Léa's hit was voided under an override: 3-4 now, and the row says 5-4.
  it('a finished bout whose score moved is judged as after a correction', async () => {
    const { service, written, matchCompletion } = setup(
      ON_TIME(),
      SHEET.filter((row) => row.sequence !== 3),
      RUNNING_EVENT,
    );

    await expect(service.recomputeSheetAgain(BOUT)).resolves.toEqual({ redScore: 3, blueScore: 4 });

    expect(matchCompletion.onMatchUncompleted).toHaveBeenCalledTimes(1);
    expect(written()?.row).toMatchObject({ red_score: 3, blue_score: 4 });
  });
});
