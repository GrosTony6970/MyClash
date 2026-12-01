import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import {
  CLUB_START_FORFEIT_RULES,
  FFAMHE_FORFEIT_RULES,
  type ForfeitRules,
} from '@myclash/types/forfeit-rules';
import { scopedTo, writesTo } from '../../common/testing/supabase-chain';
import {
  bout,
  fighterStates,
  inserted,
  outcome,
  withInjury,
} from './match-forfeits.rules.fixtures';

/**
 * A forfeit is a cause of its Fighter's status, no longer a writer of it (slice B, migration 0240):
 * the record stores what it did to its Fighter at its time (`fighter_outcome`), and the door asks
 * the status settle AFTER its own writes. Every retry of the door settles too, so a first send cut
 * short after its record is repaired by the next. What the settle then answers is probe check 16's.
 */

const asked = (injury: ForfeitRules['reasons']['injury']) => withInjury(injury);
const ASKS = asked({ outcome: 'keep_current', opponentScore: 6, fighter: 'asks' });

/** A live forfeit of Red on another bout of the Pool, made earlier. */
const earlierForfeit = (over: Record<string, unknown> = {}) => ({
  id: 'ff-earlier',
  match_id: 'm9',
  tournament_id: 'tournament-1',
  forfeiting_registration_id: 'reg-red',
  reason: 'voluntary',
  parent_forfeit_id: null,
  can_continue: true,
  auto_created: false,
  under_out_status: false,
  voided_at: null,
  'matches.pool_id': 'pool-1',
  created_at: '2026-10-21T09:00:00.000Z',
  ...over,
});

/** Her bout m1, forfeited because she was out and put back by the organiser since. */
const PUT_BACK = earlierForfeit({
  id: 'ff-put-back',
  match_id: 'm1',
  auto_created: true,
  parent_forfeit_id: 'ff-earlier',
  voided_at: '2026-10-21T09:10:00.000Z',
});

/** The tables written before each settle, and whom it settled. */
const settles = (status: ReturnType<typeof bout>['status']) =>
  status.calls.map(({ input, writesBefore }) => ({
    fighter: `${input.registrationId}@${input.tournamentId}`,
    after: writesBefore.map((write) => `${write.table}:${write.op}`),
  }));

describe('a forfeit stores what it did to its Fighter, at its time', () => {
  it('a withdrawal: the Fighter cannot continue', async () => {
    const { db, forfeit } = bout(ASKS);
    await forfeit('injury', false);
    expect(outcome(db)).toBe('withdrawn');
  });

  it('nothing when the Fighter continues', async () => {
    const { db, forfeit } = bout(ASKS);
    await forfeit('injury', true);
    expect(outcome(db)).toBeNull();
  });

  it('a disqualification when its reason disqualifies', async () => {
    const { db, forfeit } = bout(FFAMHE_FORFEIT_RULES);
    await forfeit('conduct_violation');
    expect(outcome(db)).toBe('disqualified');
  });

  it('a disqualification when it comes before the Fighter’s 1st bout', async () => {
    const { db, forfeit } = bout({ ...CLUB_START_FORFEIT_RULES, disqualifyBeforeFirstBout: true });
    await forfeit('voluntary', true);
    expect(outcome(db)).toBe('disqualified');
  });

  it('nothing for the N-th forfeit: the settle counts (ruling 80), and her bouts follow it', async () => {
    const { db, forfeit } = bout(FFAMHE_FORFEIT_RULES, [earlierForfeit()]);
    await forfeit('voluntary', true);
    // Her later Pool bout is the reconcile's, once the settle has her out (B2).
    expect(inserted(db)).toEqual([
      expect.objectContaining({ match_id: 'm1', fighter_outcome: null, can_continue: false }),
    ]);
  });

  // A black card forfeit recorded by hand has no card for the settle to count: it is its own cause.
  it.each([
    ['black_card_2', 'disqualified'],
    ['black_card_1', null],
  ])(
    'a %s forfeit recorded by hand stores what its card rule does (rulings 58, 82)',
    async (reason, want) => {
      // The built-in's 1st card ends the bout, its 2nd reaches the Tournament.
      const { db, forfeit } = bout(FFAMHE_FORFEIT_RULES);
      await forfeit(reason, true);
      expect(outcome(db)).toBe(want);
    },
  );

  it('nothing for a black card forfeit its card sent: the card is the cause (ruling 56)', async () => {
    const { db, service } = bout(FFAMHE_FORFEIT_RULES);
    await service.createForfeit(
      'm1',
      { forfeitingRegistrationId: 'reg-red', reason: 'black_card_1', canContinue: true } as never,
      {},
      undefined,
      { rules: FFAMHE_FORFEIT_RULES, cardEffect: 'tournament' },
    );
    expect(outcome(db)).toBeNull();
  });

  it('nothing for a forfeit recorded under a live withdrawal (ruling 89)', async () => {
    const withdrawal = earlierForfeit({ reason: 'injury', can_continue: false });
    const { db, forfeit } = bout(ASKS, [withdrawal, PUT_BACK]);
    await forfeit('injury', false);
    expect(inserted(db)[0]).toMatchObject({
      parent_forfeit_id: 'ff-earlier',
      fighter_outcome: null,
    });
  });

  it('a disqualification under a live withdrawal when its reason disqualifies (ruling 112)', async () => {
    const withdrawal = earlierForfeit({ reason: 'injury', can_continue: false });
    const { db, forfeit } = bout(FFAMHE_FORFEIT_RULES, [withdrawal, PUT_BACK]);
    await forfeit('conduct_violation');
    expect(inserted(db)[0]).toMatchObject({
      parent_forfeit_id: 'ff-earlier',
      fighter_outcome: 'disqualified',
    });
  });

  it('nothing for an override: nobody forfeited', async () => {
    const { db, service } = bout(FFAMHE_FORFEIT_RULES, [], 'pool', { status: 'completed' });
    await service.createForfeit('m1', {
      forfeitingRegistrationId: 'reg-red',
      reason: 'admin_correction',
      explicitScores: { forfeitingScore: 1, opponentScore: 5 },
    } as never);
    expect(outcome(db)).toBeNull();
  });
});

describe('a forfeit settles its Fighter, after its own writes', () => {
  it('once its record is written and its bout closed, and writes no status itself', async () => {
    const { db, forfeit, status } = bout(ASKS);
    await forfeit('injury', false);
    expect(settles(status)).toEqual([expect.objectContaining({ fighter: 'reg-red@tournament-1' })]);
    expect(settles(status)[0]?.after).toEqual(
      expect.arrayContaining(['match_forfeits:insert', 'matches:update']),
    );
    expect(fighterStates(db)).toEqual([]);
  });

  it('hands a Swiss bout it ended to the completion owner by its round (109)', async () => {
    // The last bout of a Swiss round ended by a forfeit closes the round: the next one pairs.
    const { forfeit, status } = bout(ASKS, [], 'swiss', { swiss_round_id: 'round-2' });
    await forfeit('injury', false);
    expect(status.calls[0]!.input.completedBout).toEqual({ matchId: 'm1', unitId: 'round-2' });
  });

  // Ruling 1212: never a disqualification lost under an answered success.
  it('a settle that fails is a server error, never the 400 of a refused forfeit', async () => {
    const { forfeit, status } = bout(ASKS);
    status.settle.mockRejectedValueOnce(new Error('the database is away'));
    const failure = await forfeit('injury', false).catch((error: unknown) => error);
    expect(failure).toEqual(new Error('the database is away'));
    expect(failure).not.toBeInstanceOf(BadRequestException);
  });

  it('settles last: a settle that fails leaves the forfeit whole, for its retry to settle', async () => {
    const { db, forfeit, status } = bout(ASKS);
    status.settle.mockRejectedValueOnce(new Error('the database is away'));
    await expect(forfeit('injury', false)).rejects.toThrow('the database is away');
    // Its record, and the result it produced stamped on it.
    expect(inserted(db).map((row) => row['match_id'])).toEqual(['m1']);
    expect(status.settle).toHaveBeenCalledTimes(1);
    expect(
      writesTo(db, 'match_forfeits').some(
        (write) =>
          scopedTo(write, 'id') === 'ff-m1' &&
          Object.hasOwn(write.row as object, 'resulting_match_state'),
      ),
    ).toBe(true);
  });
});

describe('every retry of the forfeit door settles', () => {
  const MOVED = {
    before: 'checked_in',
    after: 'withdrawn',
    forfeited: 0,
    broughtBack: 0,
    moved: true,
  };
  const ownRecord = earlierForfeit({
    id: 'ff-m1',
    match_id: 'm1',
    winner_registration_id: 'reg-blue',
    resulting_match_state: { status: 'completed' },
  });
  /** The bout as its first send completed it. */
  const ENDED = { status: 'completed', winner_registration_id: 'reg-blue', end_reason: 'forfeit' };

  it('a forfeit sent again on its bout, closed by its first send, settles, then is refused', async () => {
    const { forfeit, status } = bout(ASKS, [ownRecord], 'pool', ENDED);
    await expect(forfeit('injury', false)).rejects.toThrow('Match is already closed');
    expect(settles(status)).toEqual([{ fighter: 'reg-red@tournament-1', after: [] }]);
    // The bout its first send completed is handed on again: its bracket fills (ruling 109).
    expect(status.calls[0]!.input.completedBout).toEqual({ matchId: 'm1', unitId: 'phase-1' });
  });

  it('closed by its first send, whose settle moves the Fighter now: done (ruling 1214)', async () => {
    const { forfeit, status } = bout(ASKS, [ownRecord], 'pool', ENDED);
    status.settle.mockResolvedValueOnce(MOVED);
    await expect(forfeit('injury', false)).resolves.toMatchObject({ id: 'ff-m1' });
  });

  it('the other Fighter’s record on a closed bout settles nobody', async () => {
    const theirs = { ...ownRecord, forfeiting_registration_id: 'reg-blue' };
    const { forfeit, status } = bout(ASKS, [theirs], 'pool', { status: 'completed' });
    await expect(forfeit('injury', false)).rejects.toThrow('Match is already closed');
    expect(status.calls).toEqual([]);
  });

  it('a bout closed with no record settles nobody', async () => {
    const { forfeit, status } = bout(ASKS, [], 'pool', { status: 'completed' });
    await expect(forfeit('injury', false)).rejects.toThrow('Match is already closed');
    expect(status.calls).toEqual([]);
  });

  it('a forfeit sent again on a bout still in play completes it (ruling 1211), answers its record, and settles', async () => {
    const { db, forfeit, status } = bout(ASKS, [ownRecord]);
    await expect(forfeit('injury', false)).resolves.toMatchObject({ id: 'ff-m1' });
    expect(inserted(db)).toEqual([]);
    expect(settles(status)).toEqual([
      { fighter: 'reg-red@tournament-1', after: ['matches:update', 'match_forfeits:update'] },
    ]);
  });
});

describe('taking a forfeit back settles its Fighter: no status it found is written back', () => {
  const standing = earlierForfeit({
    id: 'ff-m1',
    match_id: 'm1',
    reason: 'injury',
    can_continue: false,
    fighter_outcome: 'withdrawn',
    downstream_match_ids: [],
    previous_match_state: { status: 'running', red_score: 2, blue_score: 3 },
    resulting_match_state: {},
    winner_registration_id: 'reg-blue',
  });
  /** The bout its record completed. */
  const HELD = {
    status: 'completed',
    winner_registration_id: 'reg-blue',
    end_reason: 'forfeit',
  };

  it('settles once the record is stamped, and writes no status', async () => {
    const { db, service, status } = bout(ASKS, [standing], 'pool', HELD);
    await service.voidForfeit('ff-m1');
    expect(settles(status)).toEqual([expect.objectContaining({ fighter: 'reg-red@tournament-1' })]);
    const stamp = writesTo(db, 'match_forfeits').find((write) =>
      Object.hasOwn(write.row as object, 'voided_at'),
    );
    expect(stamp).toBeDefined();
    expect(settles(status)[0]?.after).toContain('match_forfeits:update');
    expect(fighterStates(db)).toEqual([]);
  });

  // Ruling 112: Ana withdraws injured in bout 1; bout 2 was running, so it was not forfeited; in it
  // she commits a conduct violation, recorded under the withdrawal. The injury is voided: she stays
  // disqualified, so that forfeit stays and its bout keeps its result. The take-back voids its own
  // record only: the bouts forfeited because she was out follow her status (the settle's).
  it('voiding the withdrawal voids its own record only', async () => {
    const child = (id: string, matchId: string, over: Record<string, unknown>) =>
      earlierForfeit({
        id,
        match_id: matchId,
        parent_forfeit_id: 'ff-m1',
        // Forfeited from paused: put back, it takes no ruleset of now (nothing more to read).
        previous_match_state: { status: 'paused' },
        resulting_match_state: {},
        ...over,
      });
    const { db, service } = bout(ASKS, [
      standing,
      child('ff-auto', 'm2', { auto_created: true, can_continue: false, fighter_outcome: null }),
      child('ff-conduct', 'm3', { reason: 'conduct_violation', fighter_outcome: 'disqualified' }),
    ]);

    const result = await service.voidForfeit('ff-m1');

    const stamped = writesTo(db, 'match_forfeits')
      .filter((write) => Object.hasOwn(write.row as object, 'voided_at'))
      .map((write) => scopedTo(write, 'id'));
    expect(stamped).toEqual(['ff-m1']);
    expect(writesTo(db, 'matches').map((write) => scopedTo(write, 'id'))).toEqual(['m1']);
    // The settle brought nothing back (the double answers so).
    expect(result).toMatchObject({ cascaded_forfeit_count: 0 });
  });

  it('a take-back sent again, its record already voided, settles, then is refused', async () => {
    const voided = { ...standing, voided_at: '2026-10-21T10:00:00.000Z' };
    const { service, status } = bout(ASKS, [voided], 'pool', { status: 'running' });
    await expect(service.voidForfeit('ff-m1')).rejects.toThrow('Forfeit is already voided');
    expect(settles(status)).toEqual([{ fighter: 'reg-red@tournament-1', after: [] }]);
    // Its first send put the bout back: the other Fighter on it, when out, forfeits it.
    expect(status.calls[0]!.input.boutsPutBack).toEqual(['m1']);
  });
});
