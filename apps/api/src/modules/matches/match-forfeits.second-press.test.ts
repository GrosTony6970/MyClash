import { BadRequestException, Logger } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { captureApiException } from '../../common/observability/sentry';
import { writesTo } from '../../common/testing/supabase-chain';
import { completed, door, MOVED, RECORD, STAMPED } from './match-forfeits.fighter-repair.fixtures';
import { refuseFirstUpdate } from './match-forfeits.team.fixtures';

vi.mock('../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));

/**
 * The forfeit panel's second press for a Fighter: it repairs what the first press left undone
 * (ruling 1211) and answers done when it repaired something (ruling 1214). A team's is
 * `match-forfeits.team-retry.test.ts`.
 */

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

  // As a team's: the record did not end the bout, so no press over it is done (ruling 1214). The
  // settle still runs: a disqualification is never lost in silence (ruling 1212).
  it.each([
    ['the other side won', { winner_registration_id: 'reg-paul', end_reason: 'points' }],
    ['its winner won on the board', { winner_registration_id: 'reg-marc', end_reason: 'points' }],
    ['a forfeit of the other side', { winner_registration_id: 'reg-paul', end_reason: 'forfeit' }],
  ])(
    'a bout completed otherwise (%s): nothing is written, refused, its Fighter settled',
    async (_, ended) => {
      const again = door('single_elim', { status: 'completed', ...ended }, [HAND]);
      again.completion.onMatchCompleted.mockResolvedValueOnce(true);
      again.status.settle.mockResolvedValueOnce(MOVED);

      await expect(again.press()).rejects.toThrow('Match is already closed');

      expect(again.db.writes).toEqual([]);
      expect(again.completion.onMatchCompleted).not.toHaveBeenCalled();
      expect(again.status.settle).toHaveBeenCalledTimes(1);
    },
  );

  it.each(['reg-paul', 'reg-marc'])(
    'a completed bout that holds its result, pressed for %s: stamped and settled with it, so done (1214)',
    async (forfeitingRegistrationId) => {
      const again = door('pool', { ...completed, end_reason: 'forfeit' }, [HAND]);

      await expect(again.press({ forfeitingRegistrationId })).resolves.toMatchObject({
        id: 'forfeit-1',
        winner_registration_id: 'reg-marc',
        opponent_score: 7,
      });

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
    again.status.settle.mockImplementationOnce(async (input) => {
      again.status.calls.push({ input, writesBefore: [] });
      return MOVED;
    });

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
    const kept = {
      ...(inserts(first)[0]?.row as object),
      ...STAMPED,
      id: 'forfeit-1',
      voided_at: null,
    };

    const again = door('pool', bout, [kept]);
    again.status.settle.mockImplementationOnce(async (input) => {
      again.status.calls.push({ input, writesBefore: [] });
      return MOVED;
    });
    await expect(again.press()).resolves.toMatchObject({ id: 'forfeit-1' });

    expect(again.db.writes).toEqual([]);
    expect(boutWrites(again)).toEqual([]);
    expect(
      again.status.calls.map(({ input }) => [input.registrationId, input.completedBout]),
    ).toEqual([['reg-paul', { matchId: 'match-1', unitId: 'phase-1' }]]);
  });

  // Ruling 1214: the press answers done when the repair wrote something, else "already closed".
  describe('over a bout its first press completed', () => {
    const HELD = { ...completed, end_reason: 'forfeit' };
    const CLOSED = new BadRequestException('Match is already closed');

    it.each(['pool', 'swiss', 'single_elim', 'double_elim'])(
      'in a %s phase, nothing left to repair: refused, and nothing is written',
      async (type) => {
        const again = door(type, HELD, [{ ...HAND, ...STAMPED }]);

        await expect(again.press()).rejects.toEqual(CLOSED);

        expect(again.db.writes).toEqual([]);
        expect(again.status.calls).toHaveLength(1);
      },
    );

    it('its stamp was missing: done', async () => {
      const again = door('single_elim', HELD, [HAND]);

      await expect(again.press()).resolves.toMatchObject({ id: 'forfeit-1' });
    });

    it('its hand-on was missing: done', async () => {
      const again = door('single_elim', HELD, [{ ...HAND, ...STAMPED }]);
      again.completion.onMatchCompleted.mockResolvedValueOnce(true);

      await expect(again.press()).resolves.toMatchObject({ id: 'forfeit-1' });
    });

    it('its settle moved something: done', async () => {
      const again = door('pool', HELD, [{ ...HAND, ...STAMPED }]);
      again.status.settle.mockResolvedValueOnce(MOVED);

      await expect(again.press()).resolves.toMatchObject({ id: 'forfeit-1' });
    });

    it('its stamp fails again and nothing else moved: reported, refused', async () => {
      vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      const again = door('pool', HELD, [HAND]);
      refuseFirstUpdate(again.db, 'match_forfeits');

      await expect(again.press()).rejects.toEqual(CLOSED);

      expect(captureApiException).toHaveBeenCalledTimes(1);
    });

    it('a record taken back is no live record: refused, nobody settled', async () => {
      const again = door('pool', HELD, [{ ...HAND, voided_at: '2026-11-30T10:00:00.000Z' }]);

      await expect(again.press()).rejects.toEqual(CLOSED);

      expect(again.db.writes).toEqual([]);
      expect(again.status.calls).toEqual([]);
    });

    it('the bout was voided since: settled, and refused', async () => {
      const again = door('pool', { ...HELD, status: 'voided' }, [HAND]);
      again.status.settle.mockResolvedValueOnce(MOVED);

      await expect(again.press()).rejects.toEqual(CLOSED);

      expect(again.status.settle).toHaveBeenCalledTimes(1);
      expect(again.db.writes).toEqual([]);
    });

    it('an override of a bout voided since is refused, never answered by the record', async () => {
      const again = door('pool', { ...HELD, status: 'voided' }, [HAND]);
      again.status.settle.mockResolvedValueOnce(MOVED);
      const explicitScores = { forfeitingScore: 1, opponentScore: 5 };

      await expect(again.press({ reason: 'admin_correction', explicitScores })).rejects.toEqual(
        CLOSED,
      );
    });

    // Asked before the lock, the freeze and the side check: the record decided what it writes.
    it.each([
      ['locked', { locked_at: '2026-11-30T10:00:00.000Z' }, 'reg-paul'],
      ['of an Event that is over', {}, 'reg-paul'],
      ['pressed for a Fighter of another bout', {}, 'reg-luc'],
    ])('a bout %s, its stamp missing: done', async (what, over, forfeitingRegistrationId) => {
      const again = door('pool', { ...HELD, ...over }, [HAND]);
      if (what === 'of an Event that is over') {
        again.frozen.assertResultMutationAllowed.mockRejectedValue(new Error('over'));
      }

      await expect(again.press({ forfeitingRegistrationId })).resolves.toMatchObject({
        id: 'forfeit-1',
      });

      expect(writesTo(again.db, 'match_forfeits')).toHaveLength(1);
      expect(again.frozen.assertResultMutationAllowed).not.toHaveBeenCalled();
    });

    it('a black card’s own forfeit is refused, repaired or not (1208 to 1210)', async () => {
      const again = door('pool', HELD, [HAND]);

      await expect(again.card()).rejects.toEqual(CLOSED);

      expect(writesTo(again.db, 'match_forfeits')).toHaveLength(1);
    });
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
