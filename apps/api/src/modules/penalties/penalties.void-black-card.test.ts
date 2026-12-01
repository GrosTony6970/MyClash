import { ConflictException, HttpException, Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { captureApiException } from '../../common/observability/sentry';
import {
  filtersFor,
  scopedTo,
  selectsFor,
  supabaseChain,
  writesTo,
} from '../../common/testing/supabase-chain';
import {
  BEFORE_THE_CARD,
  REFUSED,
  SCORER,
  blackCard,
  otherForfeit,
  settles,
  setup,
  written,
  type Seed,
} from './penalties.void-black-card.fixtures';

vi.mock('../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));

/**
 * Ruling 319: taking a black card back takes back what the card did. The bout
 * returns to what it was, and a Fighter the card put out of the Tournament is
 * back in. It lands whole or not at all: where the forfeit cannot be taken
 * back, the card stays.
 *
 * The REAL `MatchForfeitsService` is under test with the service. The double
 * applies no write, so every claim here is a write and its filter.
 */
describe('PenaltiesService.voidPenalty: a black card that ended its bout', () => {
  it('a card the database refuses to void, its forfeit taken back, is a server error', async () => {
    // The pad sends again on a 5xx only: its retry voids the card and settles (review B2, m8).
    const { db, undo, status } = setup();
    const real = db.from.getMockImplementation()!;
    db.from.mockImplementation((table: string) => {
      const chain = real(table);
      if (table !== 'match_penalties') return chain;
      return Object.assign(chain, {
        update: () => supabaseChain({ data: null, error: { message: 'a lock' } }),
      });
    });

    const error = await undo().catch((err: unknown) => err);

    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(HttpException);
    expect(writesTo(db, 'match_forfeits')).toHaveLength(1);
    expect(status.calls).toEqual([]);
  });

  it('takes the forfeit back, then the card', async () => {
    const { db, scoring, undo } = setup();

    await undo();

    // The Fighter has no black card review: nothing is written to the reviews (a review is
    // brought up to date once the card is voided, `penalties.void-black-card.review.test.ts`).
    // The forfeit is voided before its bout is put back (G2.1): a bout back in play never shows
    // under a live record.
    expect(written(db)).toEqual(['match_forfeits', 'matches', 'match_penalties']);
    const [bout] = writesTo(db, 'matches');
    expect(bout?.row).toMatchObject(BEFORE_THE_CARD);
    expect(scopedTo(bout, 'id')).toBe('m1');
    const [stamp] = writesTo(db, 'match_forfeits');
    expect(stamp?.row).toMatchObject({ voided_by_user_id: SCORER });
    expect(scopedTo(stamp, 'id')).toBe('forfeit-1');
    const [card] = writesTo(db, 'match_penalties');
    expect(card?.row).toMatchObject({ voided: true, voided_reason: 'wrong fighter' });
    expect(scopedTo(card, 'id')).toBe('card-black');
    expect(scoring.recomputeMatchScore).toHaveBeenCalledWith('m1');
  });

  it('a score that cannot be read again is reported, and the Fighter is settled (1155)', async () => {
    const { scoring, status, undo } = setup();
    const fault = new OwnWordsError('the read of exchanges: no code');
    scoring.recomputeMatchScore.mockRejectedValue(fault);
    const line = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    await expect(undo()).resolves.toMatchObject({ id: 'card-black' });

    expect(vi.mocked(captureApiException).mock.calls).toEqual([
      [fault, { door: 'penalties/card-void' }],
    ]);
    expect(line.mock.calls.map(([said]) => said)).toEqual([
      'Match m1 was not scored again (penalties/card-void): the read of exchanges: no code',
    ]);
    line.mockRestore();
    expect(settles(status).map(({ registrationId }) => registrationId)).toContain('reg-blue');
  });

  it('a record that kept no result, its bout fought since: voided, and the bout stands', async () => {
    const { db, undo, status } = setup({
      forfeit: { resulting_match_state: {} },
      bout: {
        red_score: 3,
        blue_score: 5,
        end_reason: 'points',
        winner_registration_id: 'reg-blue',
      },
    });

    await undo();

    expect(written(db)).toEqual(['match_forfeits', 'match_penalties']);
    expect(settles(status)).toEqual([
      {
        registrationId: 'reg-blue',
        tournamentId: 'tournament-1',
        after: ['match_forfeits:update', 'match_penalties:update'],
      },
    ]);
  });

  it('settles the Fighter once, after the card is voided: no status written', async () => {
    const { db, status, undo } = setup();

    await undo();

    // The status the forfeit found is not written back: the settle reads what stays live. Not
    // between the two: that settle would read the card live and forfeit the bout just put back
    // (`VoidOptions.settledByCaller`).
    expect(writesTo(db, 'registrations')).toEqual([]);
    expect(settles(status)).toEqual([
      {
        registrationId: 'reg-blue',
        tournamentId: 'tournament-1',
        after: ['match_forfeits:update', 'matches:update', 'match_penalties:update'],
      },
    ]);
  });

  it('a scorekeeper’s PIN session takes it back too, and signs the void', async () => {
    const { db, undo } = setup();

    await undo('card-black', { staffAccountId: 'staff-1' });

    expect(writesTo(db, 'match_forfeits')[0]?.row).toMatchObject({
      voided_by_user_id: null,
      voided_by_staff_account_id: 'staff-1',
    });
    expect(writesTo(db, 'match_penalties')).toHaveLength(1);
  });

  it('asks whether the correction lands before the forfeit is touched (ruling 226)', async () => {
    const { db, scoring, undo } = setup();
    const refusal = new ConflictException({ code: 'correction_later_bout_fought' });
    scoring.assertCorrectionLands.mockRejectedValueOnce(refusal);

    await expect(undo()).rejects.toBe(refusal);
    expect(db.writes).toEqual([]);
  });

  it('reads the forfeit of THIS bout, THIS Fighter, made by a black card, still live', async () => {
    const { db, undo } = setup();

    await undo();

    expect(selectsFor(db.from, 'match_forfeits')[0]).toBe(
      'id, match_id, tournament_id, reason, forfeiting_registration_id, forfeiting_team_id, winner_registration_id, winner_team_id, forfeiting_score, opponent_score, resulting_match_state, replaced_at, matches(red_registration_id, red_team_id, blue_registration_id, blue_team_id)',
    );
    // The first read of the table is the leaf's; the forfeit service's follow.
    expect(filtersFor(db.from, 'match_forfeits', 'eq').slice(0, 2)).toEqual([
      ['match_id', 'm1'],
      ['forfeiting_registration_id', 'reg-blue'],
    ]);
    expect(filtersFor(db.from, 'match_forfeits', 'in')[0]).toEqual([
      'reason',
      ['black_card_1', 'black_card_2'],
    ]);
    expect(filtersFor(db.from, 'match_forfeits', 'is')[0]).toEqual(['voided_at', null]);
    // The card itself is never counted among "the others".
    expect(filtersFor(db.from, 'match_penalties', 'neq')[0]).toEqual(['id', 'card-black']);
  });
});

describe('PenaltiesService.voidPenalty: a black card that cannot be taken back whole', () => {
  it.each<[string, Seed]>([
    [
      'a reserve took the Fighter’s place',
      {
        forfeit: { replaced_at: '2026-10-06T10:00:00.000Z' },
        bout: { blue_registration_id: 'reg-chloe' },
      },
    ],
    [
      'a bout this one feeds was fought',
      {
        fed: ['m2'],
        laterBout: { status: 'completed', started_at: '2026-10-06T10:30:00.000Z' },
      },
    ],
    ['the bout was fought again since', { bout: { end_reason: 'first_to_points' } }],
  ])('refuses when %s, and writes nothing', async (_why, seed) => {
    const { db, scoring, undo } = setup(seed);

    const refusal = await undo().catch((err: unknown) => err);

    expect(refusal).toBeInstanceOf(ConflictException);
    expect((refusal as ConflictException).getResponse()).toMatchObject(REFUSED);
    expect(db.writes).toEqual([]);
    expect(scoring.recomputeMatchScore).not.toHaveBeenCalled();
  });

  // Rulings 106 and 107: refused only because the void wrote back the status the forfeit found. The
  // settle reads what stays live: the later withdrawal keeps her out, the review its two cards.
  it.each<[string, Seed]>([
    ['a later forfeit put the Fighter out again (ruling 107)', { otherForfeits: [otherForfeit()] }],
    [
      'an organiser confirmed the second black card review (ruling 106)',
      {
        reviews: [
          {
            id: 'review-1',
            tournament_id: 'tournament-1',
            registration_id: 'reg-blue',
            review_type: 'second_black_card',
            status: 'confirmed',
          },
        ],
      },
    ],
  ])('takes it back whole when %s, and settles the Fighter', async (_why, seed) => {
    const { db, status, undo } = setup(seed);

    await undo();

    expect(writesTo(db, 'match_forfeits')[0]?.row).toMatchObject({ voided_by_user_id: SCORER });
    expect(writesTo(db, 'match_penalties')[0]?.row).toMatchObject({ voided: true });
    expect(status.calls.at(-1)?.input.registrationId).toBe('reg-blue');
    expect(writesTo(db, 'registrations')).toEqual([]);
  });

  it('on an over Event the Event’s refusal comes first', async () => {
    const { db, undo } = setup({ eventStatus: 'archived' });

    await expect(undo()).rejects.toEqual(
      new ConflictException({ message: 'Event results are frozen', code: 'event_results_frozen' }),
    );
    expect(db.writes).toEqual([]);
  });
});

describe('PenaltiesService.voidPenalty: a card whose void leaves the forfeit alone', () => {
  // The black card is voided: nothing but "this card is not black" keeps the forfeit.
  it('a yellow card on a forfeited bout', async () => {
    const { db, undo } = setup({
      cards: [blackCard({ voided: true }), blackCard({ id: 'card-yellow', card: 'yellow' })],
    });

    await undo('card-yellow');

    expect(written(db)).toEqual(['match_penalties']);
  });

  it('a black card beside another live black card of the same Fighter on the bout', async () => {
    const { db, undo } = setup({ cards: [blackCard(), blackCard({ id: 'card-black-2' })] });

    await undo('card-black-2');

    expect(written(db)).toEqual(['match_penalties']);
  });

  it('a voided black card beside it does not count', async () => {
    const { db, undo } = setup({
      cards: [blackCard(), blackCard({ id: 'card-old', voided: true })],
    });

    await undo();

    expect(writesTo(db, 'match_forfeits')).toHaveLength(1);
  });

  it.each<[string, Seed['forfeit']]>([
    ['no forfeit', null],
    ['a forfeit somebody voided already', { voided_at: '2026-10-06T10:05:00.000Z' }],
  ])('a black card with %s on its bout', async (_what, forfeit) => {
    const { db, undo } = setup({ forfeit });

    await undo();

    expect(written(db)).toEqual(['match_penalties']);
  });
});
