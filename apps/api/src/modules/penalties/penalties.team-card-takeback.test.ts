import { Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  filtersFor,
  selectsFor,
  supabaseChain,
  writesTo,
} from '../../common/testing/supabase-chain';
import { TAKE_BACK_SKEW_MS } from './taken-back-since-card';
import {
  BLACK_CARD,
  CARD_SAVED_AT,
  ENDED_BY_THE_CARD,
  RECORD,
  cardOf,
  teamCardBout,
  written,
} from './penalties.team-card.fixtures';

/**
 * A team black card sent again after an organiser took a forfeit of its bout back (rulings 1111,
 * 1132), or the bout was put back in play (ruling 1209). A resend never undoes either, made at or
 * after the card was saved.
 */

const RECORD_SELECT =
  'id, match_id, tournament_id, reason, forfeiting_registration_id, forfeiting_team_id, winner_registration_id, winner_team_id, forfeiting_score, opponent_score, resulting_match_state, replaced_at, matches(red_registration_id, red_team_id, blue_registration_id, blue_team_id)';

/** The read of a forfeit taken back since the card was saved. */
const TAKEN_BACK_SELECT = 'id, replaced_at, forfeiting_registration_id, forfeiting_team_id';

describe('a team black card sent again after its forfeit was taken back', () => {
  /** The card's forfeit, written after the card was saved, then voided by an organiser. */
  const TAKEN_BACK = { ...RECORD, voided_at: '2026-11-25T10:05:00.000Z' };
  /** An earlier card's forfeit, taken back before this card was saved. */
  const EARLIER = {
    ...TAKEN_BACK,
    id: 'ff-earlier',
    created_at: '2026-11-25T09:00:00.000Z',
    voided_at: '2026-11-25T09:30:00.000Z',
  };
  /** A forfeit written before the card, taken back after it: the R2 case (ruling 1111). */
  const MADE_BEFORE_THE_CARD = {
    ...EARLIER,
    id: 'ff-before',
    voided_at: '2026-11-25T10:05:00.000Z',
  };

  it('its forfeit ran and was taken back: the resend leaves the bout in play', async () => {
    // The organiser put the bout back; the tablet never heard the first answer and sends again.
    const again = teamCardBout({ cards: [cardOf()], forfeits: [TAKEN_BACK] });

    await expect(again.send(BLACK_CARD)).resolves.toMatchObject({ id: 'card-new' });

    expect(writesTo(again.db, 'match_forfeits')).toEqual([]);
    expect(written(again.db, 'matches', 'update')).toEqual([]);
    expect(again.completion.onMatchCompleted).not.toHaveBeenCalled();
    expect(selectsFor(again.db.from, 'match_forfeits')).toEqual([RECORD_SELECT, TAKEN_BACK_SELECT]);
  });

  it('a later black card, after an earlier forfeit was taken back, forfeits on its first send', async () => {
    const first = teamCardBout({ forfeits: [EARLIER] });

    await first.send(BLACK_CARD);

    expect(written(first.db, 'match_forfeits', 'insert')).toEqual([
      expect.objectContaining({ forfeiting_team_id: 'team-red', reason: 'black_card_1' }),
    ]);
    expect(first.completion.onMatchCompleted).toHaveBeenCalledWith('m1');
  });

  it('and on its resend, when that first send stopped before its forfeit', async () => {
    const again = teamCardBout({ cards: [cardOf()], forfeits: [EARLIER] });

    await again.send(BLACK_CARD);

    expect(written(again.db, 'match_forfeits', 'insert')).toEqual([
      expect.objectContaining({ forfeiting_team_id: 'team-red', reason: 'black_card_1' }),
    ]);
    expect(again.completion.onMatchCompleted).toHaveBeenCalledWith('m1');
  });

  it('a forfeit made before the card and taken back after it stops the resend, and the card is answered', async () => {
    // Card 1 ended the bout; this card landed on the completed bout and forfeited nothing, and its
    // answer was lost; the organiser then took card 1's forfeit back and the bout is in play.
    const again = teamCardBout({ cards: [cardOf()], forfeits: [MADE_BEFORE_THE_CARD] });

    await expect(again.send(BLACK_CARD)).resolves.toMatchObject({ id: 'card-new' });

    expect(writesTo(again.db, 'match_forfeits')).toEqual([]);
    expect(written(again.db, 'matches', 'update')).toEqual([]);
    expect(again.completion.onMatchCompleted).not.toHaveBeenCalled();
    expect(selectsFor(again.db.from, 'match_forfeits')).toEqual([RECORD_SELECT, TAKEN_BACK_SELECT]);
  });

  it('a take-back a few seconds before the card still stops the resend, and says so', async () => {
    // The card was saved at 09:59:59 by the database's clock; the app's clock, a little behind,
    // stamped the organiser's take-back at 09:59:57.
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const again = teamCardBout({
      cards: [cardOf()],
      forfeits: [{ ...MADE_BEFORE_THE_CARD, voided_at: '2026-11-25T09:59:57.000Z' }],
    });

    await expect(again.send(BLACK_CARD)).resolves.toMatchObject({ id: 'card-new' });

    expect(writesTo(again.db, 'match_forfeits')).toEqual([]);
    expect(again.completion.onMatchCompleted).not.toHaveBeenCalled();
    expect(filtersFor(again.db.from, 'match_forfeits', 'gte')).toEqual([
      ['voided_at', new Date(Date.parse(CARD_SAVED_AT) - TAKE_BACK_SKEW_MS).toISOString()],
    ]);
    expect(log).toHaveBeenCalledWith(
      `A resend of the black card of team team-red saved at ${CARD_SAVED_AT} forfeits nothing: a forfeit of bout m1 was taken back since`,
    );
    log.mockRestore();
  });

  it('a take-back a minute before the card is older than it: the resend forfeits', async () => {
    const again = teamCardBout({
      cards: [cardOf()],
      forfeits: [{ ...MADE_BEFORE_THE_CARD, voided_at: '2026-11-25T09:58:59.000Z' }],
    });

    await again.send(BLACK_CARD);

    expect(written(again.db, 'match_forfeits', 'insert')).toEqual([
      expect.objectContaining({ forfeiting_team_id: 'team-red', reason: 'black_card_1' }),
    ]);
    expect(again.completion.onMatchCompleted).toHaveBeenCalledWith('m1');
  });

  it('a read of the take-backs that fails is an error: nothing is forfeited', async () => {
    const again = teamCardBout({ cards: [cardOf()] });
    const seeded = again.db.from.getMockImplementation()!;
    let reads = 0;
    again.db.from.mockImplementation((name: string) =>
      name === 'match_forfeits' && ++reads === 2
        ? supabaseChain({ data: null, error: { message: 'connection lost' } })
        : seeded(name),
    );

    await expect(again.send(BLACK_CARD)).rejects.toThrow('the read of match_forfeits: no code');
    expect(writesTo(again.db, 'match_forfeits')).toEqual([]);
    expect(again.completion.onMatchCompleted).not.toHaveBeenCalled();
  });
});

describe('a team black card sent again after its bout was put back in play (ruling 1209)', () => {
  // The card was given on the finished bout, its answer lost; the organiser reopened the bout.
  it.each([
    ['after the card', '2026-11-25T10:05:00.000Z'],
    ['a few seconds before it, on a clock a little behind', '2026-11-25T09:59:57.000Z'],
  ])('%s: nothing is forfeited, the card is answered, and it says so', async (_, at) => {
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const again = teamCardBout({ bout: { back_in_play_at: at }, cards: [cardOf()] });

    await expect(again.send(BLACK_CARD)).resolves.toMatchObject({ id: 'card-new' });

    expect(again.db.writes).toEqual([]);
    expect(again.completion.onMatchCompleted).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(
      `A resend of the black card of team team-red saved at ${CARD_SAVED_AT} forfeits nothing: bout m1 was put back in play since`,
    );
    log.mockRestore();
  });

  it('an older moment does not stop it: the resend forfeits', async () => {
    const again = teamCardBout({
      bout: { back_in_play_at: '2026-11-25T09:59:53.000Z' },
      cards: [cardOf()],
    });

    await again.send(BLACK_CARD);

    expect(written(again.db, 'match_forfeits', 'insert')).toHaveLength(1);
  });

  it('a live forfeit of the card, written after it, is still finished', async () => {
    // A Reopen voids the live forfeits: one still live came after the bout was put back in play.
    const again = teamCardBout({
      bout: { back_in_play_at: '2026-11-25T10:05:00.000Z' },
      cards: [cardOf()],
      forfeits: [{ ...RECORD, resulting_match_state: {} }],
    });

    await again.send(BLACK_CARD);

    expect(written(again.db, 'match_forfeits', 'insert')).toEqual([]);
    expect(again.completion.onMatchCompleted).toHaveBeenCalledWith('m1');
  });

  it('the first send never asks: a card on a bout just reopened forfeits', async () => {
    const first = teamCardBout({ bout: { back_in_play_at: '2099-01-01T00:00:00.000Z' } });

    await first.send(BLACK_CARD);

    expect(written(first.db, 'match_forfeits', 'insert')).toHaveLength(1);
  });
});

/**
 * A resend reads two things of the bout's forfeits: the live one its card made, to repair it, and
 * any forfeit an organiser took back since the card. The live read keeps to this bout, this team and
 * a black card's reasons; the take-back read keeps to this bout only (ruling 1132).
 */
describe('a team black card sent again: what each read keeps to', () => {
  /** When an organiser took a forfeit back, after the card was saved. */
  const VOIDED_AT = '2026-11-25T10:05:00.000Z';
  /** The bout as the blue team's black card left it: the blue team lost it, 7 to 0. */
  const ENDED_BY_BLUE = { ...ENDED_BY_THE_CARD, winner_team_id: 'team-red' };
  /** The blue team's black-card forfeit, written after the red card was saved. */
  const BLUE = {
    ...RECORD,
    id: 'ff-blue',
    forfeiting_team_id: 'team-blue',
    winner_team_id: 'team-red',
    resulting_match_state: {},
  };
  /** The red team's withdrawal from the bout, written after the card was saved. */
  const WITHDRAWAL = {
    ...RECORD,
    id: 'ff-withdrawal',
    reason: 'voluntary',
    resulting_match_state: {},
  };

  /** The resend forfeited this bout for the red team's black card. */
  const forfeitedThisBout = (again: ReturnType<typeof teamCardBout>) => {
    expect(written(again.db, 'match_forfeits', 'insert')).toEqual([
      expect.objectContaining({
        match_id: 'm1',
        forfeiting_team_id: 'team-red',
        reason: 'black_card_1',
      }),
    ]);
    expect(again.completion.onMatchCompleted).toHaveBeenCalledWith('m1');
  };

  /** The resend touched no forfeit and handed nothing on. */
  const leftAlone = (again: ReturnType<typeof teamCardBout>) => {
    expect(writesTo(again.db, 'match_forfeits')).toEqual([]);
    expect(written(again.db, 'matches', 'update')).toEqual([]);
    expect(again.completion.onMatchCompleted).not.toHaveBeenCalled();
  };

  it('a forfeit of the team on another bout is not its own: the resend forfeits this bout', async () => {
    // The red team's live black-card forfeit of bout m2, written after this card was saved.
    const again = teamCardBout({
      cards: [cardOf()],
      forfeits: [{ ...RECORD, id: 'ff-m2', match_id: 'm2' }],
    });

    await again.send(BLACK_CARD);

    forfeitedThisBout(again);
  });

  it('the other team’s live forfeit, which ended the bout, is not its own to repair', async () => {
    const again = teamCardBout({ bout: ENDED_BY_BLUE, cards: [cardOf()], forfeits: [BLUE] });

    await expect(again.send(BLACK_CARD)).resolves.toMatchObject({ id: 'card-new' });

    leftAlone(again);
  });

  it('the other team’s forfeit taken back stops the resend too (ruling 1132)', async () => {
    const again = teamCardBout({
      cards: [cardOf()],
      forfeits: [{ ...BLUE, voided_at: VOIDED_AT }],
    });

    await expect(again.send(BLACK_CARD)).resolves.toMatchObject({ id: 'card-new' });

    leftAlone(again);
  });

  it('the team’s live forfeit for another reason is not its own to repair', async () => {
    const ENDED_BY_WITHDRAWAL = { ...ENDED_BY_THE_CARD, end_reason: 'forfeit' };
    const again = teamCardBout({
      bout: ENDED_BY_WITHDRAWAL,
      cards: [cardOf()],
      forfeits: [WITHDRAWAL],
    });

    await expect(again.send(BLACK_CARD)).resolves.toMatchObject({ id: 'card-new' });

    leftAlone(again);
  });

  it('the team’s forfeit for another reason, taken back, stops the resend too (ruling 1132)', async () => {
    const again = teamCardBout({
      cards: [cardOf()],
      forfeits: [{ ...WITHDRAWAL, voided_at: VOIDED_AT }],
    });

    await expect(again.send(BLACK_CARD)).resolves.toMatchObject({ id: 'card-new' });

    leftAlone(again);
  });

  it('a forfeit of the bout taken back BEFORE the card does not stop the resend', async () => {
    const again = teamCardBout({
      cards: [cardOf()],
      forfeits: [{ ...WITHDRAWAL, voided_at: '2026-11-25T09:30:00.000Z' }],
    });

    await again.send(BLACK_CARD);

    forfeitedThisBout(again);
  });
});
