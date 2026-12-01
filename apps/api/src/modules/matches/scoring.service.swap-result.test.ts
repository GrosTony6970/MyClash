import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { captureApiException } from '../../common/observability/sentry';
import { scopedTo, supabaseChain } from '../../common/testing/supabase-chain';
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

describe('ScoringService.recomputeAfterColourSwap (ruling 1206)', () => {
  it('a swapped semi-final stays finished, with its winner, and the bracket is not told', async () => {
    const { service, written, matchCompletion, leagueRescore } = setup(
      SWAPPED_BOUT(),
      SWAPPED_SHEET,
      RUNNING_EVENT,
    );

    await expect(service.recomputeAfterColourSwap(BOUT)).resolves.toEqual({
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
    ['the bout', 'matches', 'the read of matches: no code'],
    ['the record that may hold it', 'match_forfeits', null],
    ['its hits', 'exchanges', null],
    ['its cards', 'match_penalties', null],
  ])('%s cannot be read: reported, never thrown', async (_, table, said) => {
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

    await expect(service.recomputeAfterColourSwap(BOUT)).resolves.toBeNull();

    expect(written()).toBeUndefined();
    expect(vi.mocked(captureApiException).mock.calls.map(([, at]) => at)).toEqual([
      { door: 'matches/swap-colours' },
    ]);
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatch(/^Match \S+ swapped, its score not read again: /);
    expect(logged[0]).not.toContain('fetch');
    if (said) expect(logged[0]).toContain(said);
  });

  it('the recompute of a correction still hands the same bout back (the question this skips)', async () => {
    const { service, matchCompletion } = setup(SWAPPED_BOUT(), SWAPPED_SHEET, RUNNING_EVENT);

    await service.recomputeMatchScore(BOUT);

    expect(matchCompletion.onMatchUncompleted).toHaveBeenCalledTimes(1);
  });
});
