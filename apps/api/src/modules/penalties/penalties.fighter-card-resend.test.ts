import { ConflictException, Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { quietDatabaseLog } from '../../common/testing/quiet-database-log';
import { filtersFor, supabaseChain, writesTo } from '../../common/testing/supabase-chain';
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
 * never twice, and never over a take-back made at or after the card (ruling 1111).
 */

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
    quietDatabaseLog();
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

  it('its forfeit stands and ended the bout: nothing is written', async () => {
    const again = resendDoor({ bout: AFTER_THE_CARD, forfeit: { created_at: SAVED_AT } });

    await expect(send(again)).resolves.toMatchObject(ANSWERED);

    nothingForfeited(again);
    expect(filtersFor(again.db.from, 'match_forfeits', 'gte')).toEqual([]);
  });

  it('its forfeit stands and the bout is still in play: no second record is written', async () => {
    const again = resendDoor({ forfeit: { created_at: SAVED_AT } });

    await expect(send(again)).resolves.toMatchObject(ANSWERED);

    nothingForfeited(again);
  });

  it('its forfeit was taken back after the card: nothing is written, and it says so', async () => {
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const again = resendDoor({ forfeit: { voided_at: '2026-10-20T10:02:00.000Z' } });

    await expect(send(again)).resolves.toMatchObject(ANSWERED);

    nothingForfeited(again);
    expect(filtersFor(again.db.from, 'match_forfeits', 'gte')).toEqual([
      ['voided_at', '2026-10-20T09:59:55.000Z'],
    ]);
    expect(filtersFor(again.db.from, 'match_forfeits', 'eq')).toEqual([['match_id', 'm1']]);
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

  it('a blip on the read of the take-backs is an error the pad sends again: nothing is forfeited', async () => {
    const again = resendDoor();
    const seeded = again.db.from.getMockImplementation()!;
    again.db.from.mockImplementation((table: string) =>
      table === 'match_forfeits'
        ? supabaseChain({ data: null, error: { message: 'connection lost' } })
        : seeded(table),
    );

    await expect(send(again)).rejects.toThrow('The taken-back forfeits of the bout were not read');
    nothingForfeited(again);
  });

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
      'A resend of a black card on bout m1 forfeits nothing: ConflictException',
    );
    warned.mockRestore();
  });
});
