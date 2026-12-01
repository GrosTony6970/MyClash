import { Logger } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { captureApiException } from '../../common/observability/sentry';
import { quietDatabaseLog } from '../../common/testing/quiet-database-log';
import { scopedTo, selectsFor, writesTo } from '../../common/testing/supabase-chain';
import { completed, door } from './match-forfeits.fighter-repair.fixtures';
import { MATCH_SELECT, refuseFirstUpdate } from './match-forfeits.team.fixtures';

vi.mock('../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));

/**
 * The repair of a Fighter's forfeit: its record stands and its bout was never completed. The card
 * door's resend asks for it (ruling 1208; what decides to ask is
 * `penalties.fighter-card-resend.test.ts`), and so does a second press of the hand forfeit
 * (`match-forfeits.second-press.test.ts`).
 */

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

  it.each([
    ['still their own, in the rows', {}],
    ['a reserve’s', { red_registration_id: 'reg-zoe' }],
  ])('leaves alone a bout a reserve closed the record of, the side %s', async (_, over) => {
    vi.spyOn(Logger.prototype, 'log').mockImplementationOnce(() => undefined);
    const opened = door('single_elim', over);

    await opened.repair({ replaced_at: '2026-11-30T10:00:00Z' });

    expect(opened.db.writes).toEqual([]);
    expect(opened.completion.onMatchCompleted).not.toHaveBeenCalled();
    expect(opened.status.calls).toEqual([]);
  });

  // The close of the first send failed: the record's Fighter is no side of the bout.
  it('closes the record of a Fighter who left the bout, and leaves the bout alone', async () => {
    vi.spyOn(Logger.prototype, 'log').mockImplementationOnce(() => undefined);
    const opened = door('single_elim', { red_registration_id: 'reg-zoe' });

    await opened.repair();

    expect(opened.db.writes.map(({ table, op, row }) => [table, op, row])).toEqual([
      [
        'match_forfeits',
        'update',
        { replaced_at: expect.anything(), updated_at: expect.anything() },
      ],
    ]);
    expect(scopedTo(opened.db.writes[0], 'id')).toBe('forfeit-1');
    expect(opened.completion.onMatchCompleted).not.toHaveBeenCalled();
    expect(opened.status.calls).toEqual([]);
  });

  it('a close that fails is an error, sent again', async () => {
    quietDatabaseLog();
    vi.spyOn(Logger.prototype, 'log').mockImplementationOnce(() => undefined);
    const opened = door('single_elim', { red_registration_id: 'reg-zoe' });
    refuseFirstUpdate(opened.db, 'match_forfeits');

    await expect(opened.repair()).rejects.toThrow('the write of match_forfeits');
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
