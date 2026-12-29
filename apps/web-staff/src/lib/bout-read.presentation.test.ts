/**
 * What the pad's bout says of its presentation on the big screen (rulings 1822, 1823): whether it
 * can be presented (the summary), and its step now (the row).
 *
 * The final, Anna Verdier against Chloé Marchand, is on the screen at step 2. The bout is read
 * again: a read whose summary failed must not take the control away in front of the hall, and a
 * read asked before the last press must not put the old step back.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MatchInfo } from '../components/MatchView';
import { db } from '../offline/db';
import { keepBout, keptBout } from '../offline/kept-bout';
import { boutOf, nextShown, type BoutRow, type BoutSummary, type ShownBout } from './bout-read';
import { readBoutOntoScreen } from './bout-screen-read';
import { withPressedStep } from './pressed-step';

const row = (over: Partial<BoutRow> = {}): BoutRow => ({
  id: 'final',
  match_number_label: 'F',
  status: 'scheduled',
  red_registration_id: 'reg-anna',
  blue_registration_id: 'reg-chloe',
  red_team_id: null,
  blue_team_id: null,
  red_score: 0,
  blue_score: 0,
  winner_registration_id: null,
  winner_team_id: null,
  locked_at: null,
  lice_id: 'lice-1',
  end_reason: null,
  current_round: 1,
  red_round_wins: 0,
  blue_round_wins: 0,
  rounds_json: null,
  awaiting_round_advance: false,
  presentation_step: null,
  ...over,
});

const SUMMARY: BoutSummary = {
  roundCode: 'LSW-F',
  redName: 'Anna Verdier',
  blueName: 'Chloé Marchand',
  weapon: 'longsword',
  tournamentId: 'longsword-open',
  phaseType: 'single_elim',
  presentable: true,
};

const shownOf = (match: MatchInfo): ShownBout => ({ match, readAt: null, rulesChanged: false });

describe('the presentation, as a read of the bout gives it', () => {
  it('takes the step from the row, and whether it can be presented from the summary', () => {
    const match = boutOf(row({ presentation_step: 2 }), SUMMARY);
    expect(match.presentable).toBe(true);
    expect(match.presentationStep).toBe(2);
  });

  it.each([null, undefined, 0, 5, '2'])('reads %s in the row as no step', (stored) => {
    const match = boutOf(row({ presentation_step: stored as number | null }), SUMMARY);
    expect(match.presentationStep).toBeNull();
  });

  it('a summary that says nothing of it (an older server) is a bout not presented', () => {
    const { presentable: _presentable, ...older } = SUMMARY;
    expect(boutOf(row(), older).presentable).toBe(false);
  });

  it('a read whose summary failed keeps the held "can be presented", and brings its own step', () => {
    const now = shownOf(boutOf(row({ presentation_step: 1 }), SUMMARY));
    const next = nextShown(now, boutOf(row({ presentation_step: 2 }), null), undefined);
    expect(next.match.presentable).toBe(true);
    expect(next.match.presentationStep).toBe(2);
  });

  it('a summary that says no ends it: the organiser turned the setting off', () => {
    const now = shownOf(boutOf(row({ presentation_step: 1 }), SUMMARY));
    const off = boutOf(row(), { ...SUMMARY, presentable: false });
    expect(nextShown(now, off, undefined).match.presentable).toBe(false);
  });

  it('no summary and nothing held: not known, for this bout alone', () => {
    const other = shownOf(boutOf(row({ id: 'semi' }), SUMMARY));
    const answer = boutOf(row(), null);
    expect(nextShown(null, answer, undefined).match.presentable).toBeUndefined();
    expect(nextShown(other, answer, undefined).match.presentable).toBeUndefined();
  });
});

describe('the step a press put on the screen', () => {
  it('goes on the bout of the press, and on no other', () => {
    const now = shownOf(boutOf(row(), SUMMARY));
    expect(withPressedStep(now, 'final', 3)?.match.presentationStep).toBe(3);
    expect(withPressedStep(now, 'final', null)?.match.presentationStep).toBeNull();
    // The table went to another bout while the press was on its way.
    expect(withPressedStep(now, 'semi', 3)).toBe(now);
    expect(withPressedStep(null, 'final', 3)).toBeNull();
  });
});

describe('a read of the bout beside a press', () => {
  beforeEach(() => db.reads.clear());
  afterEach(() => vi.unstubAllGlobals());

  /**
   * One read of the bout, whose row says `step`. The bout was read and kept at step 1, then the table
   * pressed: the screen shows step 2, and a press writes no copy.
   */
  async function readOver(step: number | null, olderThanPress: boolean) {
    const at1 = boutOf(row({ presentation_step: 1 }), SUMMARY);
    await keepBout(at1, 1, undefined);
    let shown: ShownBout | null = withPressedStep(shownOf(at1), 'final', 2);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        Response.json(
          url.endsWith('/summary')
            ? SUMMARY
            : row({ presentation_step: step, red_score: 1, status: 'scheduled' }),
        ),
      ),
    );
    await readBoutOntoScreen('http://api.test', 'final', {
      left: () => false,
      noLaterShown: () => true,
      isNewestAnswer: () => true,
      olderThanPress: () => olderThanPress,
      setShown: (next) => {
        shown = typeof next === 'function' ? next(shown) : next;
      },
      setUnreachable: () => undefined,
      setLoading: () => undefined,
    });
    await vi.waitFor(async () => expect((await keptBout('final'))?.match.redScore).toBe(1));
    return { shown: shown!.match, kept: (await keptBout('final'))!.match };
  }

  it('asked before the press: the step stays, and the rest of the answer is taken', async () => {
    const { shown, kept } = await readOver(1, true);
    expect(shown.presentationStep).toBe(2);
    // The copy keeps the step of its last read: with no network the control is off, whatever it says.
    expect(kept.presentationStep).toBe(1);
    // Its other news counts: a Start that the server took is never thrown away for a step.
    expect(shown.redScore).toBe(1);
  });

  it('asked after the press: its step is the newest word', async () => {
    const { shown, kept } = await readOver(null, false);
    expect(shown.presentationStep).toBeNull();
    expect(kept.presentationStep).toBeNull();
  });
});
