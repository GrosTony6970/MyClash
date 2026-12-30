import { describe, expect, it, vi } from 'vitest';
import { supabaseChain, writesTo } from '../../common/testing/supabase-chain';
import type { StaffService } from '../staff/staff.service';
import { door } from './match-forfeits.fighter-repair.fixtures';
import { MatchesController } from './matches.controller';

/**
 * "Decide the winner" (rulings 2055, 2056): the head referee says Marc (blue) wins at 3-2 to Paul
 * (red). The score stays, the Match ends, and the bracket follows. The harness is the forfeit's.
 */
const DECIDED = { reason: 'referee_decision', note: 'Two hits were not seen' };
const AT_3_2 = { red_score: 3, blue_score: 2 };
/** The record a first send saved. */
const SAVED = {
  id: 'decision-1',
  match_id: 'match-1',
  tournament_id: 'tournament-1',
  reason: 'referee_decision',
  score_policy: 'keep_current',
  forfeiting_registration_id: 'reg-paul',
  forfeiting_team_id: null,
  winner_registration_id: 'reg-marc',
  winner_team_id: null,
  forfeiting_score: 3,
  opponent_score: 2,
  resulting_match_state: {},
  voided_at: null,
};
const ENDED = {
  status: 'completed',
  winner_registration_id: 'reg-marc',
  end_reason: 'override',
  ...AT_3_2,
};
const inserts = (opened: ReturnType<typeof door>) =>
  writesTo(opened.db, 'match_forfeits').filter((write) => write.op === 'insert');
const boutWrites = (opened: ReturnType<typeof door>) =>
  writesTo(opened.db, 'matches').map((write) => write.row);

describe('a winner decision from the table', () => {
  it.each(['running', 'paused'])('ends a %s Match with the score it has', async (status) => {
    const opened = door('single_elim', { ...AT_3_2, status }, []);
    await opened.press(DECIDED);

    expect(inserts(opened)[0]?.row).toMatchObject({
      reason: 'referee_decision',
      score_policy: 'keep_current',
      winner_registration_id: 'reg-marc',
      forfeiting_score: 3,
      opponent_score: 2,
      note: 'Two hits were not seen',
      fighter_outcome: null,
      staff_account_id: 'staff-1',
    });
    expect(boutWrites(opened)).toEqual([expect.objectContaining(ENDED)]);
    expect(opened.completion.onMatchCompleted).toHaveBeenCalledWith('match-1');
    expect(opened.completion.tellDecision.mock.calls).toEqual([['forfeit-1', 'decided']]);
  });

  it('tells nobody of an organiser’s override', async () => {
    const opened = door('pool', { ...AT_3_2 }, []);
    await opened.press({ ...DECIDED, explicitScores: { forfeitingScore: 0, opponentScore: 1 } });
    expect(opened.completion.tellDecision).not.toHaveBeenCalled();
  });

  it('gives a Match that just ended to the other side, and keeps the score', async () => {
    const paulWon = { status: 'completed', winner_registration_id: 'reg-paul', ...AT_3_2 };
    const opened = door('pool', { ...paulWon, end_reason: 'time_limit' }, []);
    await opened.press(DECIDED);
    expect(boutWrites(opened)).toEqual([expect.objectContaining(ENDED)]);
  });

  it('is refused before the Start, and writes nothing', async () => {
    const opened = door('pool', { status: 'scheduled' }, []);
    await expect(opened.press(DECIDED)).rejects.toMatchObject({
      status: 409,
      response: { code: 'bout_not_started' },
    });
    expect(opened.db.writes).toEqual([]);
  });

  it('is refused on a locked Match', async () => {
    const opened = door('pool', { locked_at: '2026-12-30T10:00:00Z' }, []);
    await expect(opened.press(DECIDED)).rejects.toMatchObject({
      response: { code: 'match_locked' },
    });
  });
});

describe('the same decision sent again', () => {
  it('after its answer was lost: the saved record, and no second one', async () => {
    const stamped = { ...SAVED, resulting_match_state: ENDED };
    const opened = door('pool', { ...ENDED, locked_at: '2026-12-30T10:05:00Z' }, [stamped]);
    await expect(opened.press(DECIDED)).resolves.toMatchObject({ id: 'decision-1' });
    expect(inserts(opened)).toEqual([]);
    expect(boutWrites(opened)).toEqual([]);
    // The first send may have stopped before it told anybody; the same news is sent once.
    expect(opened.completion.tellDecision.mock.calls).toEqual([['decision-1', 'decided']]);
  });

  it('after a send that stopped before the Match ended: ends it from the record', async () => {
    const opened = door('single_elim', { ...AT_3_2, status: 'running' }, [SAVED]);
    await expect(opened.press(DECIDED)).resolves.toMatchObject({ id: 'decision-1' });
    expect(boutWrites(opened)).toEqual([expect.objectContaining(ENDED)]);
    expect(opened.completion.onMatchCompleted).toHaveBeenCalledWith('match-1');
  });

  /** Another send saves `first` between this one's read and its insert: the unique index refuses it. */
  function raced(first: object) {
    const records: Record<string, unknown>[] = [];
    const opened = door('pool', { ...AT_3_2, status: 'running' }, records);
    const ask = opened.db.from.getMockImplementation()!;
    opened.db.from.mockImplementation((table: string) => {
      const chain = ask(table);
      if (table !== 'match_forfeits') return chain;
      chain.insert.mockImplementation(() => {
        records.push({ ...SAVED, ...first });
        const message = 'duplicate key "match_forfeits_one_active_per_match"';
        return supabaseChain({ data: null, error: { code: '23505', message } });
      });
      return chain;
    });
    return opened;
  }

  it('at the same moment: the record of the one that came first, not a database fault', async () => {
    const opened = raced({});
    await expect(opened.press(DECIDED)).resolves.toMatchObject({ id: 'decision-1' });
    expect(boutWrites(opened)).toEqual([expect.objectContaining(ENDED)]);
  });

  it('at the same moment with another winner: the conflict the pad has words for', async () => {
    const other = {
      forfeiting_registration_id: 'reg-marc',
      winner_registration_id: 'reg-paul',
    };
    await expect(raced(other).press(DECIDED)).rejects.toMatchObject({
      status: 409,
      response: { code: 'match_held_by_forfeit' },
    });
  });

  it.each([
    ['another winner', [SAVED], { forfeitingRegistrationId: 'reg-marc' }],
    ['over an organiser’s override', [{ ...SAVED, score_policy: 'explicit' }], {}],
    ['over a forfeit', [{ ...SAVED, reason: 'injury' }], {}],
  ])('%s is a conflict the pad has words for', async (_what, records, over) => {
    const opened = door('pool', { ...ENDED }, records);
    await expect(opened.press({ ...DECIDED, ...over })).rejects.toMatchObject({
      status: 409,
      response: { code: 'match_held_by_forfeit' },
    });
    expect(inserts(opened)).toEqual([]);
  });
});

describe('who may decide', () => {
  function route(body: object) {
    const staff = {
      authorizeMatchOrganizer: vi.fn().mockResolvedValue({ userId: 'organiser' }),
      authorizeMatchScoring: vi.fn().mockResolvedValue({ staffAccountId: 'pin' }),
    };
    const forfeits = { createForfeit: vi.fn().mockResolvedValue({}) };
    const controller = Object.create(MatchesController.prototype) as MatchesController;
    Object.assign(controller, { staff: staff as unknown as StaffService, forfeits });
    return { staff, run: () => controller.createForfeit('m1', body as never, {} as never) };
  }

  it('the table, a piste PIN included, with no scores', async () => {
    const { staff, run } = route(DECIDED);
    await run();
    expect(staff.authorizeMatchScoring).toHaveBeenCalledTimes(1);
    expect(staff.authorizeMatchOrganizer).not.toHaveBeenCalled();
  });

  it.each([
    ['with typed scores', { ...DECIDED, explicitScores: { forfeitingScore: 0, opponentScore: 1 } }],
    ['a correction', { reason: 'admin_correction', note: 'x' }],
  ])('an organiser alone, %s', async (_what, body) => {
    const { staff, run } = route(body);
    await run();
    expect(staff.authorizeMatchOrganizer).toHaveBeenCalledTimes(1);
    expect(staff.authorizeMatchScoring).not.toHaveBeenCalled();
  });
});
