import { ConflictException, Logger, ServiceUnavailableException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  filtersFor,
  queriedTables,
  selectsFor,
  supabaseChain,
  writesTo,
} from '../../common/testing/supabase-chain';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { refuseFirstUpdate } from '../matches/match-forfeits.team.fixtures';
import {
  BLACK_CARD,
  ENDED_BY_THE_CARD,
  RECORD,
  cardOf,
  keptCard,
  keptForfeit,
  teamCardBout,
  written,
} from './penalties.team-card.fixtures';

/**
 * A team black card sent again, and taken back (ruling 972). The tablet sends a card again on a
 * server error, and its resend is the only send left to finish the team's forfeit of the Match:
 * it goes through the forfeit door's one team repair (`repairTeamForfeit`). A team's card settles
 * no status: neither the resend nor the take-back opens a review or settles anybody.
 */

const RECORD_SELECT =
  'id, match_id, tournament_id, reason, forfeiting_registration_id, forfeiting_team_id, winner_registration_id, winner_team_id, forfeiting_score, opponent_score, resulting_match_state, replaced_at, matches(red_registration_id, red_team_id, blue_registration_id, blue_team_id)';

/** The read of a team black-card forfeit taken back since the card was saved. */
const TAKEN_BACK_SELECT = 'id, replaced_at, forfeiting_registration_id, forfeiting_team_id';

/** The forfeit's write that kept its result (`stampResultingState`). */
const stamps = (db: ReturnType<typeof teamCardBout>['db']) =>
  written(db, 'match_forfeits', 'update').filter((row) => 'resulting_match_state' in row);

describe('a team black card sent again after a send cut short', () => {
  it('the forfeit failed after the card: the resend ends the Match', async () => {
    const first = teamCardBout();
    refuseFirstUpdate(first.db, 'matches');
    await expect(first.send(BLACK_CARD)).rejects.toThrow(/was not completed by its forfeit/);
    expect(written(first.db, 'match_penalties', 'insert')).toHaveLength(1);

    const again = teamCardBout({ cards: [keptCard(first.db)], forfeits: [keptForfeit(first.db)] });
    await expect(again.send(BLACK_CARD)).resolves.toMatchObject({ id: 'card-new' });

    expect(written(again.db, 'match_penalties', 'insert')).toEqual([]);
    expect(written(again.db, 'match_forfeits', 'insert')).toEqual([]);
    expect(written(again.db, 'matches', 'update')).toEqual([
      expect.objectContaining({
        status: 'completed',
        winner_team_id: 'team-blue',
        red_score: 0,
        blue_score: 7,
        end_reason: 'black_card',
      }),
    ]);
    expect(stamps(again.db)).toHaveLength(1);
    expect(again.completion.onMatchCompleted).toHaveBeenCalledWith('m1');
    expect(selectsFor(again.db.from, 'match_forfeits')).toEqual([RECORD_SELECT]);
    expect(again.status.settle).not.toHaveBeenCalled();
    expect(queriedTables(again.db.from)).not.toContain('tournament_penalty_reviews');
  });

  it('the forfeit never ran: the resend forfeits the Match', async () => {
    // The card stood and the server failed before its forfeit (a lost connection, say).
    const again = teamCardBout({ cards: [cardOf()] });

    await again.send(BLACK_CARD);

    expect(written(again.db, 'match_forfeits', 'insert')).toEqual([
      expect.objectContaining({
        forfeiting_team_id: 'team-red',
        reason: 'black_card_1',
        opponent_score: 7,
      }),
    ]);
    expect(again.completion.onMatchCompleted).toHaveBeenCalledWith('m1');
    // The live record, then the take-backs since the card, then the forfeit's own reads.
    expect(selectsFor(again.db.from, 'match_forfeits').slice(0, 2)).toEqual([
      RECORD_SELECT,
      TAKEN_BACK_SELECT,
    ]);
    // The take-back read: this bout, voided, at or after the card less the clock allowance; no
    // team, no reason (ruling 1132).
    expect(filtersFor(again.db.from, 'match_forfeits', 'gte')).toEqual([
      ['voided_at', '2026-11-25T09:59:54.000Z'],
    ]);
    expect(filtersFor(again.db.from, 'match_forfeits', 'not').slice(0, 1)).toEqual([
      ['voided_at', 'is', null],
    ]);
    // The live read's two, then the take-back read's one: it names no team.
    expect(filtersFor(again.db.from, 'match_forfeits', 'eq').slice(0, 3)).toEqual([
      ['match_id', 'm1'],
      ['forfeiting_team_id', 'team-red'],
      ['match_id', 'm1'],
    ]);
  });

  it('the result was not kept: a resend stamps the completed bout and hands it on', async () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const first = teamCardBout();
    refuseFirstUpdate(first.db, 'match_forfeits');
    // The card is answered (ruling 1205's shape); its answer can still be lost on the way.
    await expect(first.send(BLACK_CARD)).resolves.toMatchObject({ id: 'card-new' });
    expect(first.completion.onMatchCompleted).toHaveBeenCalledWith('m1');

    const again = teamCardBout({
      bout: ENDED_BY_THE_CARD,
      cards: [keptCard(first.db)],
      forfeits: [keptForfeit(first.db)],
    });
    await expect(again.send(BLACK_CARD)).resolves.toMatchObject({ id: 'card-new' });

    expect(written(again.db, 'matches', 'update')).toEqual([]);
    expect(stamps(again.db)).toHaveLength(1);
    expect(again.completion.onMatchCompleted).toHaveBeenCalledWith('m1');
    expect(again.status.settle).not.toHaveBeenCalled();
  });

  it('a card given on a bout already completed is answered, and forfeits nothing', async () => {
    const again = teamCardBout({ bout: ENDED_BY_THE_CARD, cards: [cardOf()] });

    await expect(again.send(BLACK_CARD)).resolves.toMatchObject({ id: 'card-new' });

    expect(written(again.db, 'match_forfeits', 'insert')).toEqual([]);
    expect(again.completion.onMatchCompleted).not.toHaveBeenCalled();
  });

  it('a read of its forfeit that fails is an error, never "no forfeit": nothing is forfeited again', async () => {
    const again = teamCardBout({ cards: [cardOf()] });
    const seeded = again.db.from.getMockImplementation()!;
    again.db.from.mockImplementation((name: string) =>
      name === 'match_forfeits'
        ? supabaseChain({ data: null, error: { message: 'connection lost' } })
        : seeded(name),
    );

    await expect(again.send(BLACK_CARD)).rejects.toThrow('the read of match_forfeits: no code');
    expect(writesTo(again.db, 'match_forfeits')).toEqual([]);
    expect(again.completion.onMatchCompleted).not.toHaveBeenCalled();
  });

  it('a saved black card that names no side is an error, and nothing runs for it', async () => {
    const again = teamCardBout({ cards: [{ ...cardOf(), team_id: null }] });

    await expect(again.send(BLACK_CARD)).rejects.toThrow('Card card-new names no side');
    expect(writesTo(again.db, 'match_forfeits')).toEqual([]);
    expect(again.status.settle).not.toHaveBeenCalled();
    expect(queriedTables(again.db.from)).not.toContain('tournament_penalty_reviews');
  });
});

/**
 * Ruling 1210: a card the server holds is answered whatever its forfeit answers, as a Fighter's is
 * (ruling 240), or the pad holds a saved card as refused. A fault is sent again.
 */
describe('a team black card sent again whose forfeit is refused', () => {
  const warnings = () => vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  const answeredAndLogged = async (
    again: ReturnType<typeof teamCardBout>,
    refusal: string,
  ): Promise<void> => {
    const warned = warnings();
    await expect(again.send(BLACK_CARD)).resolves.toMatchObject({ id: 'card-new' });

    expect(written(again.db, 'matches', 'update')).toEqual([]);
    expect(again.completion.onMatchCompleted).not.toHaveBeenCalled();
    expect(warned).toHaveBeenCalledWith(
      `A resend of a black card on bout m1 forfeits nothing: ${refusal}`,
    );
    warned.mockRestore();
  };

  it.each([
    [
      'a locked bout',
      { locked_at: '2026-11-25T10:01:00.000Z' },
      '400 match_locked, Match is locked',
    ],
    ['a voided bout', { status: 'voided' }, '400 match_already_closed, Match is already closed'],
  ])('%s: the card is answered, and it says so', async (_, bout, refusal) => {
    await answeredAndLogged(teamCardBout({ bout, cards: [cardOf()] }), refusal);
  });

  it('an Event over: the same', async () => {
    const again = teamCardBout({ cards: [cardOf()] });
    vi.spyOn(again.forfeits, 'createForfeit').mockRejectedValueOnce(
      new ConflictException({ code: 'event_results_frozen', message: 'Event results are frozen' }),
    );

    await answeredAndLogged(again, '409 event_results_frozen, Event results are frozen');
  });

  it('a record the database refuses: the same, with the code', async () => {
    quietFailedCalls();
    const again = teamCardBout({ cards: [cardOf()] });
    const seeded = again.db.from.getMockImplementation()!;
    again.db.from.mockImplementation((name: string) => {
      const chain = seeded(name);
      if (name === 'match_forfeits')
        chain.insert = vi.fn(() =>
          supabaseChain({ data: null, error: { code: '23514', message: 'a check' } }),
        ) as never;
      return chain;
    });

    await answeredAndLogged(again, '400 database_refused, The database refused this request.');
  });

  it('a lost connection on its forfeit is an error the pad sends again', async () => {
    quietFailedCalls();
    const again = teamCardBout({ cards: [cardOf()] });
    const seeded = again.db.from.getMockImplementation()!;
    again.db.from.mockImplementation((name: string) => {
      const chain = seeded(name);
      if (name === 'match_forfeits')
        chain.insert = vi.fn(() =>
          supabaseChain({ data: null, error: { code: '', message: 'TypeError: fetch failed' } }),
        ) as never;
      return chain;
    });

    await expect(again.send(BLACK_CARD)).rejects.toThrow('the write of match_forfeits: no code');
    expect(written(again.db, 'matches', 'update')).toEqual([]);
  });

  it('a server error of 5xx, and the read of its rules, are errors the pad sends again', async () => {
    const down = teamCardBout({ cards: [cardOf()] });
    vi.spyOn(down.forfeits, 'createForfeit').mockRejectedValueOnce(
      new ServiceUnavailableException('down'),
    );
    await expect(down.send(BLACK_CARD)).rejects.toThrow('down');

    const noRules = teamCardBout({ cards: [cardOf()] });
    const seeded = noRules.db.from.getMockImplementation()!;
    noRules.db.from.mockImplementation((name: string) =>
      name === 'penalty_rulesets'
        ? supabaseChain({ data: null, error: { message: 'connection lost' } })
        : seeded(name),
    );
    await expect(noRules.send(BLACK_CARD)).rejects.toThrow('connection lost');
  });
});

describe('a team black card taken back', () => {
  it('a 2nd black card of the team taken back leaves the forfeit its 1st made', async () => {
    const second = { ...cardOf(), id: 'card-2', client_uuid: 'uuid-2' };
    const { db, service, completion } = teamCardBout({
      bout: ENDED_BY_THE_CARD,
      cards: [cardOf(), second],
      forfeits: [RECORD],
    });

    await service.voidPenalty('card-2', { reason: 'given twice' }, { staffAccountId: 'staff-1' });

    expect(written(db, 'match_forfeits', 'update')).toEqual([]);
    expect(written(db, 'matches', 'update')).toEqual([]);
    expect(completion.onBoutPutBack).not.toHaveBeenCalled();
    expect(written(db, 'match_penalties', 'update')).toEqual([
      expect.objectContaining({ voided: true }),
    ]);
  });

  it('puts the bout back through its forfeit’s void, with no review and no settle', async () => {
    const { db, service, completion, status } = teamCardBout({
      bout: ENDED_BY_THE_CARD,
      cards: [cardOf()],
      forfeits: [RECORD],
    });

    await service.voidPenalty('card-new', { reason: 'wrong team' }, { staffAccountId: 'staff-1' });

    expect(written(db, 'match_forfeits', 'update')).toEqual([
      expect.objectContaining({ voided_at: expect.any(String) }),
    ]);
    expect(written(db, 'matches', 'update')).toEqual([
      expect.objectContaining({
        status: 'running',
        red_score: 2,
        blue_score: 3,
        winner_team_id: null,
      }),
    ]);
    expect(completion.onBoutPutBack).toHaveBeenCalledWith('m1');
    expect(written(db, 'match_penalties', 'update')).toEqual([
      expect.objectContaining({ voided: true }),
    ]);
    expect(status.settle).not.toHaveBeenCalled();
    expect(queriedTables(db.from)).not.toContain('tournament_penalty_reviews');
  });
});
