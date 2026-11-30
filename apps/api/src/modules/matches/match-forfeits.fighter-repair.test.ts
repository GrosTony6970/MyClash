import { Logger } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CLUB_START_FORFEIT_RULES } from '@myclash/types/forfeit-rules';
import { captureApiException } from '../../common/observability/sentry';
import { mockSupabase, selectsFor, writesTo } from '../../common/testing/supabase-chain';
import { fighterStatusDouble } from './fighter-status.fixtures';
import { MatchForfeitsService } from './match-forfeits.service';
import { MATCH_SELECT, refuseFirstUpdate } from './match-forfeits.team.fixtures';

vi.mock('../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));

/**
 * The repair of a Fighter's forfeit: its record stands and its bout was never completed. The card
 * door's resend asks for it (ruling 1208; what decides to ask is
 * `penalties.fighter-card-resend.test.ts`), and so does a second press of the hand forfeit (ruling
 * 1211).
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
  voided_at: null,
};

/** The rules a first press is recorded by. */
const RULES = {
  tournaments: {
    rows: [{ id: 'tournament-1', event_id: 'event-1', penalty_ruleset_id: 'pr-1' }],
  },
  penalty_rulesets: {
    rows: [
      {
        id: 'pr-1',
        first_black_card_forfeit: 'match',
        second_black_card_forfeit: 'tournament',
        forfeit_rules: CLUB_START_FORFEIT_RULES,
      },
    ],
  },
};

function door(
  type: string,
  over: Record<string, unknown> = {},
  forfeits: Record<string, unknown>[] = [RECORD],
) {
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
  const db = mockSupabase({
    matches: { rows: [bout] },
    match_forfeits: { rows: forfeits, returning: { id: 'forfeit-1' } },
    ...RULES,
  });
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
  const actor = { staffAccountId: 'staff-1' };
  return {
    db,
    completion,
    status,
    /** A press of the forfeit panel. */
    press: (over: object = {}) =>
      service.createForfeit(
        'match-1',
        { forfeitingRegistrationId: 'reg-paul', reason: 'voluntary', ...over } as never,
        actor,
      ),
    repair: (over: object = {}) => service.repairCardForfeit({ ...RECORD, ...over }, actor),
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

  // Its completion landed and its answer was lost: no step after it ran.
  const HELD = { ...completed, ended_at: '2026-11-30T10:00:00.000Z' };

  it('a completed bout that holds its result: stamped and settled, never completed again', async () => {
    const { db, completion, status, repair } = door('pool', HELD);

    await repair();

    expect(writesTo(db, 'matches')).toEqual([]);
    expect(writesTo(db, 'match_forfeits').map((write) => Object.keys(write.row as object))).toEqual(
      [['resulting_match_state', 'updated_at']],
    );
    expect(status.calls.map(({ input }) => input.completedBout)).toEqual([
      { matchId: 'match-1', unitId: 'phase-1' },
    ]);
    expect(completion.onMatchCompleted).not.toHaveBeenCalled();
  });

  it('a completed bracket bout that holds its result is handed on', async () => {
    const { db, completion, repair } = door('single_elim', HELD);

    await repair();

    expect(completion.onMatchCompleted).toHaveBeenCalledWith('match-1');
    expect(writesTo(db, 'matches')).toEqual([]);
  });

  it('a record that kept its result is not stamped again', async () => {
    const opened = door('single_elim', HELD);

    await opened.repair({ resulting_match_state: completed });

    expect(opened.db.writes).toEqual([]);
    expect(opened.completion.onMatchCompleted).toHaveBeenCalledWith('match-1');
  });

  it.each([
    ['voided', { status: 'voided' }],
    ['ended on the board', { ...HELD, end_reason: 'first_to_points' }],
    ['won by the other Fighter', { ...HELD, winner_registration_id: 'reg-paul' }],
    ['still to be decided', { ...HELD, winner_registration_id: null }],
  ])('leaves alone a bout %s', async (_, over) => {
    const opened = door('single_elim', over);

    await opened.repair();

    expect(opened.db.writes).toEqual([]);
    expect(opened.completion.onMatchCompleted).not.toHaveBeenCalled();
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

  it('a stamp that fails is reported, and the Fighter is settled', async () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { db, status, repair } = door('pool');
    refuseFirstUpdate(db, 'match_forfeits');

    await expect(repair()).resolves.toBeUndefined();

    expect(writesTo(db, 'matches')).toHaveLength(1);
    expect(captureApiException).toHaveBeenCalledTimes(1);
    expect(status.calls).toHaveLength(1);
  });

  it('a completion that fails is an error: nothing after it runs', async () => {
    const { db, completion, status, repair } = door('single_elim');
    refuseFirstUpdate(db, 'matches');

    await expect(repair()).rejects.toThrow('was not completed by its forfeit');

    expect(completion.onMatchCompleted).not.toHaveBeenCalled();
    expect(status.calls).toEqual([]);
  });
});

describe('a hand forfeit pressed again (ruling 1211)', () => {
  const HAND = { ...RECORD, reason: 'voluntary' };
  const COMPLETED = expect.objectContaining({ ...completed, end_reason: 'forfeit' });
  const boutWrites = (opened: ReturnType<typeof door>) =>
    writesTo(opened.db, 'matches').map((write) => write.row);
  const inserts = (opened: ReturnType<typeof door>) =>
    writesTo(opened.db, 'match_forfeits').filter((write) => write.op === 'insert');

  beforeEach(() => vi.mocked(captureApiException).mockClear());

  it('its bout was not completed: the second press completes it', async () => {
    const first = door('pool', {}, []);
    refuseFirstUpdate(first.db, 'matches');
    await expect(first.press()).rejects.toThrow('was not completed by its forfeit');
    const kept = { ...(inserts(first)[0]?.row as object), id: 'forfeit-1', voided_at: null };

    const again = door('pool', {}, [kept]);
    await expect(again.press()).resolves.toMatchObject({ id: 'forfeit-1' });

    expect(inserts(again)).toEqual([]);
    expect(boutWrites(again)).toEqual([
      expect.objectContaining({
        status: 'completed',
        winner_registration_id: 'reg-marc',
        end_reason: 'forfeit',
      }),
    ]);
  });

  it('stamps it, and settles its Fighter once, with the bout it completed', async () => {
    const again = door('pool', {}, [HAND]);

    await again.press();

    expect(boutWrites(again)).toEqual([COMPLETED]);
    expect(writesTo(again.db, 'match_forfeits').map((write) => write.op)).toEqual(['update']);
    expect(again.status.calls.map(({ input }) => input.completedBout)).toEqual([
      { matchId: 'match-1', unitId: 'phase-1' },
    ]);
  });

  it('hands a bracket bout on', async () => {
    const again = door('double_elim', {}, [HAND]);

    await again.press();

    expect(again.completion.onMatchCompleted).toHaveBeenCalledWith('match-1');
  });

  it('pressed for the other Fighter: the record decides, as a team’s', async () => {
    const again = door('pool', {}, [HAND]);

    await again.press({ forfeitingRegistrationId: 'reg-marc' });

    expect(boutWrites(again)).toEqual([COMPLETED]);
    expect(again.status.calls.map(({ input }) => input.registrationId)).toEqual(['reg-paul']);
  });

  it('a bout completed otherwise: nothing is written, the press is refused, its Fighter is settled', async () => {
    const again = door('pool', { status: 'completed' }, [HAND]);

    await expect(again.press()).rejects.toThrow('Match is already closed');

    expect(again.db.writes).toEqual([]);
    expect(again.status.calls).toHaveLength(1);
  });

  it.each(['reg-paul', 'reg-marc'])(
    'a completed bout that holds its result, pressed for %s: stamped and settled with it, then refused',
    async (forfeitingRegistrationId) => {
      const again = door('pool', { ...completed, end_reason: 'forfeit' }, [HAND]);

      await expect(again.press({ forfeitingRegistrationId })).rejects.toThrow(
        'Match is already closed',
      );

      expect(boutWrites(again)).toEqual([]);
      expect(writesTo(again.db, 'match_forfeits')).toHaveLength(1);
      expect(
        again.status.calls.map(({ input }) => [input.registrationId, input.completedBout]),
      ).toEqual([['reg-paul', { matchId: 'match-1', unitId: 'phase-1' }]]);
    },
  );

  it('a reserve took the Fighter’s place: the reserve’s bout is left alone', async () => {
    vi.spyOn(Logger.prototype, 'log').mockImplementationOnce(() => undefined);
    const again = door('single_elim', { red_registration_id: 'reg-zoe' }, [HAND]);

    await expect(again.press({ forfeitingRegistrationId: 'reg-zoe' })).resolves.toMatchObject({
      id: 'forfeit-1',
    });

    expect(again.db.writes).toEqual([]);
    expect(again.status.calls).toEqual([]);
  });

  it('a reserve took the place and the settle of the first press failed: pressed again, it settles', async () => {
    const again = door('single_elim', { red_registration_id: 'reg-zoe' }, [HAND]);

    await expect(again.press()).rejects.toThrow('must belong to the current match');

    expect(again.db.writes).toEqual([]);
    expect(again.status.calls.map(({ input }) => input.registrationId)).toEqual(['reg-paul']);
  });

  it('a Fighter of another bout, pressed here, settles nobody', async () => {
    const again = door('single_elim', {}, [HAND]);

    await expect(again.press({ forfeitingRegistrationId: 'reg-luc' })).rejects.toThrow(
      'must belong to the current match',
    );

    expect(again.db.writes).toEqual([]);
    expect(again.status.calls).toEqual([]);
  });

  it('a locked bout is refused before the repair', async () => {
    const again = door('pool', { locked_at: '2026-11-30T10:00:00.000Z' }, [HAND]);

    await expect(again.press()).rejects.toThrow();

    expect(again.db.writes).toEqual([]);
  });

  it('a completion that fails again is an error: nothing after it runs', async () => {
    const again = door('pool', {}, [HAND]);
    refuseFirstUpdate(again.db, 'matches');

    await expect(again.press()).rejects.toThrow('was not completed by its forfeit');

    expect(again.status.calls).toEqual([]);
    expect(captureApiException).not.toHaveBeenCalled();
  });

  // Ruling 1212, from the first press to the one that repairs it.
  it('the settle of the first press failed: it is an error, and the second press settles and hands on', async () => {
    const first = door('pool', {}, []);
    first.status.settle.mockRejectedValueOnce(new Error('a blip'));
    await expect(first.press()).rejects.toThrow('a blip');
    const bout = boutWrites(first)[0] as Record<string, unknown>;
    const kept = { ...(inserts(first)[0]?.row as object), id: 'forfeit-1', voided_at: null };

    const again = door('pool', bout, [kept]);
    await expect(again.press()).rejects.toThrow('Match is already closed');

    expect(boutWrites(again)).toEqual([]);
    expect(
      again.status.calls.map(({ input }) => [input.registrationId, input.completedBout]),
    ).toEqual([['reg-paul', { matchId: 'match-1', unitId: 'phase-1' }]]);
  });

  it.each([
    ['still in play', {}],
    ['completed', { ...completed, end_reason: 'forfeit' }],
  ])('a settle that fails again over a bout %s is an error again', async (_, over) => {
    const again = door('pool', over, [HAND]);
    again.status.settle.mockRejectedValueOnce(new Error('a blip'));

    await expect(again.press()).rejects.toThrow('a blip');

    expect(captureApiException).not.toHaveBeenCalled();
  });
});
