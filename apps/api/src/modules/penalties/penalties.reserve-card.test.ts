import { ConflictException, Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { scopedTo, selectsFor, writesTo } from '../../common/testing/supabase-chain';
import {
  AFTER_THE_CARD,
  FORFEIT,
  REFUSED,
  blackCard,
  setup,
  type Seed,
} from './penalties.void-black-card.fixtures';

/**
 * Ruling 1215. Paul did not show, and Chloé (`reg-blue`), a reserve, took his place: his forfeit is
 * closed (`replaced_at`), and her black card acts as any Fighter's, on its first send, on its resend
 * and when it is taken back.
 */

const SAVED_AT = '2026-10-20T10:00:00.000Z';
const CARD = blackCard({ client_uuid: 'card-uuid', reason: 'dangerous', recorded_at: SAVED_AT });
/** Paul's forfeit, by a black card of his own: closed by Chloé. */
const PAULS = {
  ...FORFEIT,
  id: 'forfeit-paul',
  forfeiting_registration_id: 'reg-paul',
  winner_registration_id: 'reg-red',
  reason: 'black_card_1',
  replacement_registration_id: 'reg-blue',
  replaced_at: '2026-10-20T09:00:00.000Z',
  resulting_match_state: {},
};

const door = (seed: Seed = {}) =>
  setup({
    forfeit: null,
    otherForfeits: [PAULS],
    cardPath: { first: 'match', second: 'match' },
    ...seed,
  });

const send = ({ service }: ReturnType<typeof door>, registrationId = 'reg-blue') =>
  service.createPenalty(
    'm1',
    {
      clientUuid: 'card-uuid',
      sequence: 1,
      registrationId,
      directCard: 'black',
      reason: 'dangerous',
      occurredAt: SAVED_AT,
    } as never,
    { staffAccountId: 'staff-1' },
  );

/** Chloé's forfeit, her bout ended by it, and nothing on Paul's record. */
function forfeitedByChloe({ db }: ReturnType<typeof door>) {
  const records = writesTo(db, 'match_forfeits');
  expect(records.filter((write) => write.op === 'insert').map((write) => write.row)).toEqual([
    expect.objectContaining({
      match_id: 'm1',
      forfeiting_registration_id: 'reg-blue',
      reason: 'black_card_1',
    }),
  ]);
  expect(records.map((write) => scopedTo(write, 'id'))).not.toContain('forfeit-paul');
  expect(writesTo(db, 'matches').map((write) => write.row)).toEqual([
    expect.objectContaining({
      status: 'completed',
      winner_registration_id: 'reg-red',
      end_reason: 'black_card',
    }),
  ]);
}

describe('a black card of the reserve who took a no-show’s place', () => {
  it('its first send forfeits the bout', async () => {
    const first = door({ cards: [] });

    await send(first);

    forfeitedByChloe(first);
  });

  it('its resend, the forfeit never made, forfeits it', async () => {
    const again = door({ cards: [CARD] });

    await expect(send(again)).resolves.toMatchObject({ id: 'card-black' });

    forfeitedByChloe(again);
  });

  // A take-back of Paul's closed forfeit puts nothing back in play: it stops no card.
  it('its resend, Paul’s closed forfeit taken back since the card, forfeits it', async () => {
    const takenBack = { ...PAULS, voided_at: '2026-10-20T10:02:00.000Z' };
    const again = door({ cards: [CARD], otherForfeits: [takenBack] });

    await send(again);

    forfeitedByChloe(again);
    expect(selectsFor(again.db.from, 'match_forfeits')[1]).toBe(
      'id, replaced_at, forfeiting_registration_id, forfeiting_team_id',
    );
  });

  it('its take-back puts her bout back, and leaves Paul’s record', async () => {
    const { db, undo } = setup({ otherForfeits: [PAULS] });

    await undo();

    expect(writesTo(db, 'match_forfeits').map((write) => scopedTo(write, 'id'))).toEqual([
      'forfeit-1',
    ]);
    expect(writesTo(db, 'matches').map((write) => write.row)).toEqual([
      expect.objectContaining({ status: 'running', winner_registration_id: null }),
    ]);
  });
});

describe('the black card of the Fighter a reserve replaced', () => {
  const PAULS_CARD = blackCard({ ...CARD, id: 'card-paul', registration_id: 'reg-paul' });

  it('sent again forfeits nothing: its record was closed', async () => {
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const again = door({ cards: [PAULS_CARD] });

    await expect(send(again, 'reg-paul')).resolves.toMatchObject({ id: 'card-paul' });

    expect(writesTo(again.db, 'match_forfeits')).toEqual([]);
    expect(writesTo(again.db, 'matches')).toEqual([]);
    expect(log).toHaveBeenCalledWith(
      'The forfeit of bout m1 completes nothing: its Fighter left the bout',
    );
    // The card is a cause of his status: he is settled, as after any card.
    expect(again.status.calls.map(({ input }) => input.registrationId)).toEqual(['reg-paul']);
    log.mockRestore();
  });

  // Ruling 1111: the organiser voided it and put him back on the bout, and kept the card.
  it('sent again, his closed record taken back since and he back on the bout: nothing', async () => {
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const again = door({
      cards: [PAULS_CARD],
      otherForfeits: [{ ...PAULS, voided_at: '2026-10-20T10:02:00.000Z' }],
      bout: { blue_registration_id: 'reg-paul' },
    });

    await expect(send(again, 'reg-paul')).resolves.toMatchObject({ id: 'card-paul' });

    expect(writesTo(again.db, 'match_forfeits')).toEqual([]);
    expect(writesTo(again.db, 'matches')).toEqual([]);
    log.mockRestore();
  });

  // Both stand: he was put back by hand over his closed record, then got a black card.
  const BACK = { blue_registration_id: 'reg-paul' };
  const LIVE = {
    ...PAULS,
    id: 'forfeit-live',
    replacement_registration_id: null,
    replaced_at: null,
  };

  // Put back on the bout over his closed record, then given a black card: that card made none.
  it('sent again, he back on the bout and his card’s forfeit never made: it forfeits the bout', async () => {
    const again = door({ cards: [PAULS_CARD], bout: BACK });

    await send(again, 'reg-paul');

    expect(writesTo(again.db, 'match_forfeits')[0]).toMatchObject({
      op: 'insert',
      row: { forfeiting_registration_id: 'reg-paul', reason: 'black_card_1' },
    });
    expect(writesTo(again.db, 'matches').map((write) => write.row)).toEqual([
      expect.objectContaining({ status: 'completed', winner_registration_id: 'reg-red' }),
    ]);
  });

  it('is taken back, he back on the bout and no forfeit of it made: the closed record is left', async () => {
    const { db, undo } = door({ cards: [PAULS_CARD], bout: BACK });

    await undo('card-paul');

    expect(writesTo(db, 'match_penalties')).toHaveLength(1);
    expect(writesTo(db, 'match_forfeits')).toEqual([]);
  });

  it('sent again over both his records: the live one is repaired', async () => {
    const again = door({ cards: [PAULS_CARD], otherForfeits: [PAULS, LIVE], bout: BACK });

    await send(again, 'reg-paul');

    expect(writesTo(again.db, 'matches')).toHaveLength(1);
    expect(writesTo(again.db, 'match_forfeits').map((write) => scopedTo(write, 'id'))).toEqual([
      'forfeit-live',
    ]);
  });

  it('is taken back over both his records: the live one is', async () => {
    const ended = { ...AFTER_THE_CARD, ...BACK };
    const { db, undo } = setup({
      forfeit: null,
      cards: [PAULS_CARD],
      otherForfeits: [PAULS, { ...LIVE, resulting_match_state: AFTER_THE_CARD }],
      bout: ended,
    });

    await undo('card-paul');

    expect(writesTo(db, 'match_forfeits').map((write) => scopedTo(write, 'id'))).toEqual([
      'forfeit-live',
    ]);
    expect(writesTo(db, 'match_penalties')).toHaveLength(1);
  });

  it('is not taken back when the close of its record failed', async () => {
    const matches = { red_registration_id: 'reg-red', blue_registration_id: 'reg-blue' };
    const { db, undo } = door({ cards: [PAULS_CARD], otherForfeits: [{ ...LIVE, matches }] });

    const refusal = await undo('card-paul').catch((error: unknown) => error);

    expect((refusal as ConflictException).getResponse()).toMatchObject(REFUSED);
    expect(db.writes).toEqual([]);
  });

  it('is not taken back while its closed record stands', async () => {
    const { db, undo } = door({ cards: [PAULS_CARD] });

    const refusal = await undo('card-paul').catch((error: unknown) => error);

    expect(refusal).toBeInstanceOf(ConflictException);
    expect((refusal as ConflictException).getResponse()).toMatchObject(REFUSED);
    expect(db.writes).toEqual([]);
  });

  it('is, once the organiser voided that record: the bout is left alone', async () => {
    const voided = { ...PAULS, voided_at: '2026-10-20T11:00:00.000Z' };
    const { db, undo } = door({ cards: [PAULS_CARD], otherForfeits: [voided] });

    await undo('card-paul');

    expect(writesTo(db, 'match_penalties')).toHaveLength(1);
    expect(writesTo(db, 'matches')).toEqual([]);
    expect(writesTo(db, 'match_forfeits')).toEqual([]);
  });
});
