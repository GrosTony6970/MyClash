import { Logger } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { captureApiException } from '../../common/observability/sentry';
import { mockSupabase, selectsFor, writesTo } from '../../common/testing/supabase-chain';
import { fighterStatusDouble } from './fighter-status.fixtures';
import { MatchForfeitsService } from './match-forfeits.service';
import { MATCH_SELECT, refuseFirstUpdate } from './match-forfeits.team.fixtures';

vi.mock('../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));

/**
 * The repair of a Fighter's black card forfeit (ruling 1208): its record stands and its bout was
 * never completed. The card door's resend asks for it; what decides to ask is
 * `penalties.fighter-card-resend.test.ts`.
 */

const RECORD = {
  id: 'forfeit-1',
  match_id: 'match-1',
  tournament_id: 'tournament-1',
  reason: 'black_card_1',
  forfeiting_registration_id: 'reg-paul',
  forfeiting_team_id: null,
  winner_registration_id: 'reg-marc',
  winner_team_id: null,
  forfeiting_score: 0,
  opponent_score: 7,
  resulting_match_state: {},
};

function door(type: string, over: Record<string, unknown> = {}) {
  const bout = {
    id: 'match-1',
    phase_id: 'phase-1',
    red_registration_id: 'reg-paul',
    red_team_id: null,
    blue_team_id: null,
    blue_registration_id: 'reg-marc',
    red_score: 1,
    blue_score: 1,
    status: 'paused',
    phases: { id: 'phase-1', type, tournament_id: 'tournament-1', config_json: {} },
    ...over,
  };
  const db = mockSupabase({ matches: { rows: [bout] }, match_forfeits: { rows: [RECORD] } });
  const completion = { onMatchCompleted: vi.fn(async (_matchId: string) => undefined) };
  const status = fighterStatusDouble(undefined, () => db.writes);
  const service = new MatchForfeitsService(
    db as never,
    completion as never,
    undefined,
    undefined,
    undefined,
    undefined,
    status,
  );
  return {
    db,
    completion,
    status,
    repair: () => service.repairCardForfeit(RECORD, { staffAccountId: 'staff-1' }),
  };
}

const completed = {
  status: 'completed',
  winner_registration_id: 'reg-marc',
  winner_team_id: null,
  red_score: 0,
  blue_score: 7,
  end_reason: 'black_card',
};

describe('the repair of a Fighter’s black card forfeit', () => {
  beforeEach(() => vi.mocked(captureApiException).mockClear());

  it('completes a Pool bout from its record, stamps it, and settles the Fighter last', async () => {
    const { db, completion, status, repair } = door('pool');

    await repair();

    expect(writesTo(db, 'matches').map((write) => write.row)).toEqual([
      expect.objectContaining(completed),
    ]);
    expect(writesTo(db, 'match_forfeits').map((write) => Object.keys(write.row as object))).toEqual(
      [['resulting_match_state', 'updated_at']],
    );
    expect(status.calls).toHaveLength(1);
    expect(status.calls[0]?.writesBefore).toHaveLength(2);
    expect(status.calls[0]?.input).toEqual({
      registrationId: 'reg-paul',
      tournamentId: 'tournament-1',
      actor: { userId: undefined, staffAccountId: 'staff-1' },
      completedBout: { matchId: 'match-1', unitId: 'phase-1' },
      boutsPutBack: undefined,
    });
    // A Pool bout is handed on by its settle.
    expect(completion.onMatchCompleted).not.toHaveBeenCalled();
    expect(selectsFor(db.from, 'matches')[0]).toBe(MATCH_SELECT);
  });

  it('hands a bracket bout on: its winner goes to the next bout', async () => {
    const { completion, status, repair } = door('single_elim');

    await repair();

    expect(completion.onMatchCompleted).toHaveBeenCalledWith('match-1');
    expect(status.calls[0]?.input.completedBout).toBeUndefined();
  });

  it.each(['completed', 'voided'])('leaves a %s bout alone', async (status) => {
    const opened = door('pool', { status });

    await opened.repair();

    expect(opened.db.writes).toEqual([]);
    expect(opened.status.calls).toEqual([]);
  });

  it('leaves alone a bout a reserve took the Fighter’s place in', async () => {
    vi.spyOn(Logger.prototype, 'log').mockImplementationOnce(() => undefined);
    const opened = door('single_elim', { red_registration_id: 'reg-zoe' });

    await opened.repair();

    expect(opened.db.writes).toEqual([]);
    expect(opened.completion.onMatchCompleted).not.toHaveBeenCalled();
    expect(opened.status.calls).toEqual([]);
  });

  it('a stamp and a settle that fail are reported: the bout is completed, so it is done', async () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { db, status, repair } = door('pool');
    refuseFirstUpdate(db, 'match_forfeits');
    status.settle.mockRejectedValueOnce(new Error('a blip'));

    await expect(repair()).resolves.toBeUndefined();

    expect(writesTo(db, 'matches')).toHaveLength(1);
    expect(captureApiException).toHaveBeenCalledTimes(2);
  });

  it('a completion that fails is an error: nothing after it runs', async () => {
    const { db, completion, status, repair } = door('single_elim');
    refuseFirstUpdate(db, 'matches');

    await expect(repair()).rejects.toThrow('was not completed by its forfeit');

    expect(completion.onMatchCompleted).not.toHaveBeenCalled();
    expect(status.calls).toEqual([]);
  });
});
