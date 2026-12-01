import { ConflictException, Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  filtersFor,
  selectsFor,
  supabaseChain,
  writesTo,
} from '../../common/testing/supabase-chain';
import { refuseFirstUpdate } from '../matches/match-forfeits.team.fixtures';
import {
  AFTER_THE_CARD,
  FORFEIT,
  blackCard,
  setup,
  type CardPath,
  type Seed,
} from './penalties.void-black-card.fixtures';

/**
 * Ruling 1207. A Fighter's black card is saved, and its forfeit fails on a blip: the pad keeps the
 * card and sends it again. The resend answered the saved card and left the bout in play under a
 * black card that should have ended it. Now it writes the missing forfeit, as a team's resend does:
 * never twice, and never over a take-back made at or after the card (ruling 1111). A forfeit whose
 * record was saved and whose bout was not completed completes it (ruling 1208).
 */

const RECORD_SELECT =
  'id, match_id, tournament_id, reason, forfeiting_registration_id, forfeiting_team_id, winner_registration_id, winner_team_id, forfeiting_score, opponent_score, resulting_match_state, replaced_at, matches(red_registration_id, red_team_id, blue_registration_id, blue_team_id)';

const ENDS_THE_BOUT: CardPath = { first: 'match', second: 'match' };
const SAVED_AT = '2026-10-20T10:00:00.000Z';
const SAVED = blackCard({ client_uuid: 'card-uuid', reason: 'dangerous', recorded_at: SAVED_AT });
const FETCH_FAILED = { code: '', message: 'TypeError: fetch failed' };

/** The bout running, the card as `seed` has it, under a list whose black card ends the bout. */
const door = (seed: Seed = {}, path = ENDS_THE_BOUT) =>
  setup({ forfeit: null, cardPath: path, ...seed });
/** The card already saved by a first send. */
const resendDoor = (seed: Seed = {}, path = ENDS_THE_BOUT) =>
  door({ cards: [SAVED], ...seed }, path);

const send = ({ service }: ReturnType<typeof door>) =>
  service.createPenalty(
    'm1',
    {
      clientUuid: 'card-uuid',
      sequence: 1,
      registrationId: 'reg-blue',
      directCard: 'black',
      reason: 'dangerous',
      occurredAt: '2026-10-20T10:00:00.000Z',
    } as never,
    { staffAccountId: 'staff-1' },
  );

const rows = (opened: ReturnType<typeof door>, table: string, op: string) =>
  writesTo(opened.db, table)
    .filter((write) => write.op === op)
    .map((write) => write.row);
const ANSWERED = { id: 'card-black' };
const nothingForfeited = (opened: ReturnType<typeof door>) => {
  expect(writesTo(opened.db, 'match_forfeits')).toEqual([]);
  expect(writesTo(opened.db, 'matches')).toEqual([]);
  expect(writesTo(opened.db, 'match_penalties')).toEqual([]);
};

describe('a Fighter’s black card sent again (ruling 1207)', () => {
  it('its forfeit failed after the card: the resend writes it and ends the bout', async () => {
    quietFailedCalls();
    const first = door();
    const seeded = first.db.from.getMockImplementation()!;
    first.db.from.mockImplementation((table: string) => {
      const chain = seeded(table);
      if (table === 'match_forfeits')
        chain.insert = vi.fn(() => supabaseChain({ data: null, error: FETCH_FAILED })) as never;
      return chain;
    });
    await expect(send(first)).rejects.toThrow('the write of match_forfeits: no code');
    expect(rows(first, 'match_penalties', 'insert')).toHaveLength(1);

    const again = resendDoor();
    await expect(send(again)).resolves.toMatchObject(ANSWERED);

    expect(rows(again, 'match_penalties', 'insert')).toEqual([]);
    expect(rows(again, 'match_forfeits', 'insert')).toEqual([
      expect.objectContaining({
        match_id: 'm1',
        forfeiting_registration_id: 'reg-blue',
        reason: 'black_card_1',
        note: 'dangerous',
      }),
    ]);
    expect(rows(again, 'matches', 'update')).toEqual([
      expect.objectContaining({ status: 'completed', end_reason: 'black_card' }),
    ]);
  });

  // The card is the first or the second it was when it was given, whatever was given since.
  it.each([
    ['another given after it', '2026-10-20T10:05:00.000Z', 'black_card_1'],
    ['another given before it', '2026-10-20T09:00:00.000Z', 'black_card_2'],
  ])('its forfeit is written by its resend, %s: %s is %s', async (_, recorded_at, reason) => {
    const other = blackCard({ id: 'card-other', match_id: 'm2', recorded_at });
    const again = resendDoor({ cards: [SAVED, other] });

    await expect(send(again)).resolves.toMatchObject(ANSWERED);

    expect(rows(again, 'match_forfeits', 'insert')).toEqual([expect.objectContaining({ reason })]);
  });

  it('its forfeit stands and ended the bout: nothing is written, its bout is handed on again', async () => {
    const ended = { created_at: SAVED_AT, winner_registration_id: 'reg-red', winner_team_id: null };
    const again = resendDoor({ bout: AFTER_THE_CARD, forfeit: ended });

    await expect(send(again)).resolves.toMatchObject(ANSWERED);

    nothingForfeited(again);
    // The record's settle hands its Pool bout on (ruling 109), then the card's.
    expect(again.status.calls.map(({ input }) => input.completedBout)).toEqual([
      { matchId: 'm1', unitId: 'phase-1' },
      undefined,
    ]);
    expect(filtersFor(again.db.from, 'match_forfeits', 'gte')).toEqual([]);
  });

  it('its forfeit was taken back after the card: nothing is written, and it says so', async () => {
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const again = resendDoor({ forfeit: { voided_at: '2026-10-20T10:02:00.000Z' } });

    await expect(send(again)).resolves.toMatchObject(ANSWERED);

    nothingForfeited(again);
    expect(filtersFor(again.db.from, 'match_forfeits', 'gte')).toEqual([
      ['voided_at', '2026-10-20T09:59:55.000Z'],
    ]);
    // The live read's two, then the take-back read's one: it names no Fighter.
    expect(filtersFor(again.db.from, 'match_forfeits', 'eq')).toEqual([
      ['match_id', 'm1'],
      ['forfeiting_registration_id', 'reg-blue'],
      ['match_id', 'm1'],
    ]);
    expect(selectsFor(again.db.from, 'match_forfeits')).toEqual([
      RECORD_SELECT,
      'id, replaced_at, forfeiting_registration_id, forfeiting_team_id',
    ]);
    expect(filtersFor(again.db.from, 'match_forfeits', 'is')).toEqual([['voided_at', null]]);
    expect(log).toHaveBeenCalledWith(
      `A resend of the black card of registration reg-blue saved at ${SAVED_AT} forfeits nothing: a forfeit of bout m1 was taken back since`,
    );
    log.mockRestore();
  });

  it('a take-back older than the card does not stop it', async () => {
    const again = resendDoor({ forfeit: { ...FORFEIT, voided_at: '2026-10-20T09:58:00.000Z' } });

    await send(again);

    expect(rows(again, 'match_forfeits', 'insert')).toHaveLength(1);
  });

  it('a list whose black card ends nothing forfeits nothing on the resend either', async () => {
    const again = resendDoor({}, { first: 'none', second: 'none' });

    await expect(send(again)).resolves.toMatchObject(ANSWERED);

    nothingForfeited(again);
  });

  it.each([
    [1, 'the read of match_forfeits: no code'],
    [2, 'the read of match_forfeits: no code'],
  ])(
    'a blip on read %i of the forfeits is an error the pad sends again: nothing is forfeited',
    async (nth, words) => {
      const again = resendDoor();
      const seeded = again.db.from.getMockImplementation()!;
      let reads = 0;
      again.db.from.mockImplementation((table: string) =>
        table === 'match_forfeits' && ++reads === nth
          ? supabaseChain({ data: null, error: { message: 'connection lost' } })
          : seeded(table),
      );

      await expect(send(again)).rejects.toThrow(words);
      nothingForfeited(again);
    },
  );

  it('a forfeit that fails again is an error the pad sends again', async () => {
    const again = resendDoor();
    vi.spyOn(again.forfeits, 'createForfeit').mockRejectedValueOnce(new Error('a blip'));

    await expect(send(again)).rejects.toThrow('a blip');
  });

  // Ruling 240: a card the server holds is answered, or the pad holds a saved card as refused.
  it('a forfeit refused (the Event is over) stops nothing: the card is answered and settled', async () => {
    const warned = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const again = resendDoor();
    vi.spyOn(again.forfeits, 'createForfeit').mockRejectedValueOnce(
      new ConflictException({ code: 'event_results_frozen', message: 'Event results are frozen' }),
    );

    await expect(send(again)).resolves.toMatchObject(ANSWERED);

    nothingForfeited(again);
    expect(again.status.calls).toHaveLength(1);
    expect(warned).toHaveBeenCalledWith(
      'A resend of a black card on bout m1 forfeits nothing: 409 event_results_frozen, Event results are frozen',
    );
    warned.mockRestore();
  });
});

describe('a Fighter’s black card sent again after its bout was put back in play (ruling 1209)', () => {
  const putBackAt = (back_in_play_at: string) => resendDoor({ bout: { back_in_play_at } });

  it.each([
    ['after the card', '2026-10-20T10:05:00.000Z'],
    ['as the database writes the time', '2026-10-20 10:05:00+00'],
    ['a few seconds before it, on a clock a little behind', '2026-10-20T09:59:57.000Z'],
  ])(
    '%s: nothing is forfeited, the card is answered and settled, and it says so',
    async (_, at) => {
      const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
      const again = putBackAt(at);

      await expect(send(again)).resolves.toMatchObject(ANSWERED);

      nothingForfeited(again);
      expect(again.status.calls).toHaveLength(1);
      expect(log).toHaveBeenCalledWith(
        `A resend of the black card of registration reg-blue saved at ${SAVED_AT} forfeits nothing: bout m1 was put back in play since`,
      );
      log.mockRestore();
    },
  );

  it('an older moment does not stop it: the resend forfeits', async () => {
    const again = putBackAt('2026-10-20T09:59:54.000Z');

    await send(again);

    expect(rows(again, 'match_forfeits', 'insert')).toHaveLength(1);
  });

  it('the first send never asks: a card on a bout just reopened forfeits', async () => {
    const first = door({ cards: [], bout: { back_in_play_at: '2099-01-01T00:00:00.000Z' } });

    await send(first);

    expect(rows(first, 'match_forfeits', 'insert')).toHaveLength(1);
  });

  it('a time that cannot be read is an error, never "never put back"', async () => {
    const again = putBackAt('not a time');

    await expect(send(again)).rejects.toThrow('when bout m1 was last put back in play');
    nothingForfeited(again);
  });
});

describe('a Fighter’s black card sent again over its record and a bout in play (ruling 1208)', () => {
  /** The record the first send wrote: reg-red wins 0 to 5, no result kept. */
  const CUT_SHORT = {
    created_at: SAVED_AT,
    reason: 'black_card_1',
    forfeiting_team_id: null,
    winner_registration_id: 'reg-red',
    winner_team_id: null,
    forfeiting_score: 0,
    opponent_score: 5,
    resulting_match_state: {},
  };
  const completedByTheRecord = (opened: ReturnType<typeof door>) => {
    expect(rows(opened, 'match_forfeits', 'insert')).toEqual([]);
    expect(rows(opened, 'matches', 'update')).toEqual([
      expect.objectContaining({
        status: 'completed',
        winner_registration_id: 'reg-red',
        red_score: 5,
        blue_score: 0,
        end_reason: 'black_card',
      }),
    ]);
  };

  it('the bout was not completed: the resend completes it from the record, stamps it and settles', async () => {
    const first = door();
    refuseFirstUpdate(first.db, 'matches');
    await expect(send(first)).rejects.toThrow('was not completed by its forfeit');
    const record = rows(first, 'match_forfeits', 'insert')[0] as Record<string, unknown>;

    const again = resendDoor({ forfeit: { ...CUT_SHORT, ...record } });
    await expect(send(again)).resolves.toMatchObject(ANSWERED);

    expect(rows(again, 'match_forfeits', 'insert')).toEqual([]);
    expect(rows(again, 'matches', 'update')).toEqual([
      expect.objectContaining({
        status: 'completed',
        winner_registration_id: 'reg-red',
        end_reason: 'black_card',
      }),
    ]);
    expect(rows(again, 'match_forfeits', 'update')).toEqual([
      expect.objectContaining({ resulting_match_state: expect.anything() }),
    ]);
    // The record's own settle hands its Pool bout on (ruling 109), then the card's.
    expect(again.status.calls.map(({ input }) => input.completedBout)).toEqual([
      { matchId: 'm1', unitId: 'phase-1' },
      undefined,
    ]);
    expect(again.status.calls[0]?.input).toMatchObject({
      registrationId: 'reg-blue',
      tournamentId: 'tournament-1',
    });
  });

  it('the rules of now end nothing: the record still decides', async () => {
    const again = resendDoor({ forfeit: CUT_SHORT }, { first: 'none', second: 'none' });

    await expect(send(again)).resolves.toMatchObject(ANSWERED);

    completedByTheRecord(again);
  });

  it('a reserve took the Fighter’s place: their bout is left alone, and it says so', async () => {
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const again = resendDoor({
      forfeit: { ...CUT_SHORT, replaced_at: SAVED_AT },
      bout: { blue_registration_id: 'reg-zoe' },
    });

    await expect(send(again)).resolves.toMatchObject(ANSWERED);

    nothingForfeited(again);
    expect(log).toHaveBeenCalledWith(
      'The forfeit of bout m1 completes nothing: its Fighter left the bout',
    );
    log.mockRestore();
  });

  it('the other Fighter’s record, another reason, another bout: not its own to repair', async () => {
    for (const over of [
      { forfeiting_registration_id: 'reg-red' },
      { reason: 'injury' },
      { match_id: 'm7' },
    ]) {
      const again = resendDoor({ forfeit: { ...CUT_SHORT, ...over } });
      vi.spyOn(again.forfeits, 'createForfeit').mockResolvedValueOnce({} as never);
      const repair = vi.spyOn(again.forfeits, 'repairCardForfeit');

      await send(again);

      expect(repair).not.toHaveBeenCalled();
    }
  });

  it('its settle fails after the completion: an error the pad sends again, and that send settles', async () => {
    const again = resendDoor({ forfeit: CUT_SHORT });
    again.status.settle.mockRejectedValueOnce(new Error('a blip'));
    await expect(send(again)).rejects.toThrow('a blip');

    const then = resendDoor({ bout: AFTER_THE_CARD, forfeit: CUT_SHORT });
    await expect(send(then)).resolves.toMatchObject(ANSWERED);

    expect(then.status.calls.map(({ input }) => input.completedBout)).toEqual([
      { matchId: 'm1', unitId: 'phase-1' },
      undefined,
    ]);
  });

  it('a completion that fails again is an error the pad sends again', async () => {
    const again = resendDoor({ forfeit: CUT_SHORT });
    refuseFirstUpdate(again.db, 'matches');

    await expect(send(again)).rejects.toThrow('was not completed by its forfeit');
    expect(again.status.calls).toEqual([]);
  });
});
