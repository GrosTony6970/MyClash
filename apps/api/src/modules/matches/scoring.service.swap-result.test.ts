import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { captureApiException } from '../../common/observability/sentry';
import { scopedTo, supabaseChain } from '../../common/testing/supabase-chain';
import { rescoreAfterSave } from './rescore-after-save';
import {
  BOUT,
  hit,
  phase,
  RUNNING_EVENT,
  setup,
  storedBout,
} from './scoring.service.corrections.fixtures';

vi.mock('../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));

const FETCH_FAILED = { data: null, error: { code: '', message: 'TypeError: fetch failed' } };

afterEach(() => vi.restoreAllMocks());

/**
 * Ruling 1206: a colour swap of a finished bout keeps it finished.
 *
 * A semi-final of a running Event: Léa (`red`) beat Marc (`blue`) 5-4 when the time ran out, and
 * she went on to the final. The organiser swaps the colours. The swap (0294) has moved each
 * Fighter with her hits and her stored score: Léa is blue now with 5, Marc red with 4, and Léa
 * still holds the win. The recompute after it asked the correction's question, which hands back
 * any bout ended on time in a running Event (`correctionOutcome`), changed or not: the semi-final
 * was reopened, Léa's place in the final cleared. A swap never changes who won, so its recompute
 * does not ask: the bout stays finished, its winner stays, the bracket is not told anything.
 */
const SWAPPED_BOUT = () =>
  storedBout({
    red_registration_id: 'blue',
    blue_registration_id: 'red',
    winner_registration_id: 'red',
    red_score: 4,
    blue_score: 5,
    match_number_label: 'R1M1',
    phases: phase('single_elim'),
  });
// Léa's hits are blue now, Marc's red: 4-5.
const SWAPPED_SHEET = [hit(1, 'blue', 3), hit(2, 'red', 2), hit(3, 'blue', 2), hit(4, 'red', 2)];

describe('ScoringService.recomputeKeepingResult (ruling 1206)', () => {
  it('a swapped semi-final stays finished, with its winner, and the bracket is not told', async () => {
    const { service, written, matchCompletion, leagueRescore } = setup(
      SWAPPED_BOUT(),
      SWAPPED_SHEET,
      RUNNING_EVENT,
    );

    await expect(service.recomputeKeepingResult(BOUT)).resolves.toEqual({
      redScore: 4,
      blueScore: 5,
    });

    // The score is still derived from the sheet, and nothing else of the row moves.
    expect(Object.keys(written()?.row ?? {}).sort()).toEqual([
      'blue_score',
      'red_score',
      'updated_at',
    ]);
    expect(written()?.row).toMatchObject({ red_score: 4, blue_score: 5 });
    expect(scopedTo(written(), 'id')).toBe(BOUT);
    // Not reopened (the final's slot is not cleared), not decided again (the final not rewritten).
    expect(matchCompletion.resultChangeContext).not.toHaveBeenCalled();
    expect(matchCompletion.onMatchUncompleted).not.toHaveBeenCalled();
    expect(matchCompletion.onResultChanged).not.toHaveBeenCalled();
    expect(matchCompletion.onMatchCompleted).not.toHaveBeenCalled();
    expect(leagueRescore.afterResultWrite).toHaveBeenCalledWith(BOUT);
  });

  // The swap has landed: an error is answered by a second press, which swaps back.
  it.each([
    ['the bout', 'matches', 'scoring/score-read'],
    ['the record that may hold it', 'match_forfeits', 'matches/swap-colours'],
    ['its hits', 'exchanges', 'matches/swap-colours'],
    ['its cards', 'match_penalties', 'matches/swap-colours'],
  ])('%s cannot be read: reported, never thrown', async (_, table, door) => {
    const logged: string[] = [];
    vi.spyOn(Logger.prototype, 'error').mockImplementation((line: unknown) => {
      logged.push(String(line));
    });
    vi.mocked(captureApiException).mockClear();
    const forfeited = { ...SWAPPED_BOUT(), end_reason: 'forfeit' };
    const { service, db, written } = setup(
      table === 'match_forfeits' ? forfeited : SWAPPED_BOUT(),
      SWAPPED_SHEET,
      RUNNING_EVENT,
    );
    const real = db.service.from;
    db.service.from = vi.fn((name: string) =>
      name === table ? supabaseChain(FETCH_FAILED) : real(name),
    ) as never;

    // As the swap's door asks it.
    await rescoreAfterSave(BOUT, 'matches/swap-colours', () =>
      service.recomputeKeepingResult(BOUT),
    );

    expect(written()).toBeUndefined();
    expect(vi.mocked(captureApiException).mock.calls.map(([, at]) => at)).toEqual([{ door }]);
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatch(
      table === 'matches'
        ? /^the read of matches failed: no code$/
        : /^Match m1 was not scored again \(matches\/swap-colours\): /,
    );
    expect(logged[0]).not.toContain('fetch');
  });

  it('the recompute of a correction still hands the same bout back (the question this skips)', async () => {
    const { service, matchCompletion } = setup(SWAPPED_BOUT(), SWAPPED_SHEET, RUNNING_EVENT);

    await service.recomputeMatchScore(BOUT);

    expect(matchCompletion.onMatchUncompleted).toHaveBeenCalledTimes(1);
  });
});

/**
 * A colour swap between two rounds. Anna won round 1 in red, 7-6; the colours are swapped; Marc, red
 * now, wins round 2. One round each: the series goes on and nobody advances. With round 1 left on its
 * old colour (the swap before 0295), Marc holds both rounds and advances: the second case.
 *
 * What the swap WRITES is SQL, and no test of this file runs it: each case starts from the rows it
 * leaves. Its proof is the cascade probe on a real database (`scripts/db-cascade-probe.mjs`, its
 * cases in `scripts/lib/swap-sides-probe.mjs`). These two say what those rows are worth.
 */
describe('ScoringService.recomputeMatchScore — a series swapped after round 1', () => {
  const FORMAT = { pointCap: 7, bestOf: { pool: 3, bracket: 3, finals: 3 } };
  const inRound2 = (row: ReturnType<typeof hit>) => ({ ...row, round_number: 2 });
  const ROUND_1 = { round: 1, redScore: 6, blueScore: 7, endReason: 'first_to_points' };
  // Round 1 as the swap leaves it: Anna's hits blue, Marc's red.
  const AFTER_SWAP = [
    hit(1, 'blue', 3),
    hit(2, 'blue', 3),
    hit(3, 'blue', 1),
    hit(4, 'red', 3),
    hit(5, 'red', 3),
    inRound2(hit(6, 'red', 3)),
    inRound2(hit(7, 'red', 3)),
    inRound2(hit(8, 'red', 1)),
  ];
  /** Round 1 as held by `winnerColor`: 'blue' is Anna's, moved with her; 'red' is the colour she left. */
  const swapped = (winnerColor: 'red' | 'blue') =>
    storedBout({
      phases: phase('single_elim'),
      match_rules: {
        ruleset_code: 'TF_v1',
        ruleset_version: '1.1.0',
        ruleset_config: { matchFormat: FORMAT },
        scoring_config_json: null,
      },
      match_number_label: 'QF1',
      status: 'running',
      winner_registration_id: null,
      end_reason: null,
      current_round: 2,
      awaiting_round_advance: false,
      red_registration_id: 'reg-marc',
      blue_registration_id: 'reg-anna',
      rounds_json: [{ ...ROUND_1, winnerColor }],
      red_round_wins: winnerColor === 'red' ? 1 : 0,
      blue_round_wins: winnerColor === 'blue' ? 1 : 0,
    });

  it('is 1-1 once Marc wins round 2, and nobody advances', async () => {
    const { service, written, matchCompletion } = setup(swapped('blue'), AFTER_SWAP, RUNNING_EVENT);

    await service.recomputeMatchScore(BOUT);

    expect(written()?.row).toMatchObject({
      red_round_wins: 1,
      blue_round_wins: 1,
      awaiting_round_advance: true,
    });
    expect(written()?.row).not.toHaveProperty('status');
    expect(matchCompletion.onMatchCompleted).not.toHaveBeenCalled();
  });

  it('is 2-0 to Marc on rows whose closed round was left on its old colour', async () => {
    // The closed round and the sheet disagree: the recompute says so.
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    const { service, written } = setup(swapped('red'), AFTER_SWAP, RUNNING_EVENT);

    await service.recomputeMatchScore(BOUT);

    expect(written()?.row).toMatchObject({ red_round_wins: 2, blue_round_wins: 0 });
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
