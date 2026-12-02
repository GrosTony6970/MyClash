import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { DATABASE_REFUSED_MESSAGE, SEQUENCE_TAKEN_MESSAGE } from '../../common/database-failed';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  selectsFor,
  supabaseChain,
  writesTo,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { PAD, dto, setup } from './protests.fixtures';

/**
 * Ruling 1148: on the pad's routes a failed database call answers by its code. A blip (no code, a
 * lost connection) is a 500, which the pad keeps and sends again by itself; a refusal the data
 * caused is a 400 in our words. A protest whose number is taken says so (`sequence_taken`, the
 * plan's call 6): still a 400, so the pad's cure reads the sheet and sends it once more.
 */

/** A failed fetch, as postgrest-js answers it: no code. */
const FETCH_FAILED = { code: '', message: 'TypeError: fetch failed', details: '', hint: '' };
const NONE = { data: null, error: null };
const SEQUENCE_TAKEN = {
  code: '23505',
  message: 'duplicate key value violates unique constraint "match_protests_match_id_sequence_key"',
  details: 'Key (match_id, sequence)=(m1, 7) already exists.',
  hint: '',
};

/** The protest table: the read of the pad id finds none, the insert answers `insert`, then `after`. */
const protestTable = (
  insert: { code: string; message: string },
  after: { data: unknown; error: null } = NONE,
): TableSeed => [NONE, { data: null, error: insert }, after];

/** The error a door threw, or null when it answered. */
const failureOf = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: unknown) => error,
  );

describe('POST /matches/:id/protests: a failed insert answers by its code (1148)', () => {
  it('a number another entry holds is a 400 coded sequence_taken, the pad’s cure', async () => {
    quietFailedCalls();
    const { db, service } = setup({ protests: protestTable(SEQUENCE_TAKEN) });

    const error = await failureOf(service.createProtest('m1', dto(), PAD));

    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toEqual({
      code: 'sequence_taken',
      message: SEQUENCE_TAKEN_MESSAGE,
    });
    // The race read ran: a fresh pad id, so the number is what is taken.
    expect(selectsFor(db.from, 'match_protests')).toEqual(['*', '*', '*']);
    expect(writesTo(db, 'match_protests')).toHaveLength(1);
  });

  // The plan's call 7: by the code, never the text, which is in the server's language.
  it('a lost race is answered by the saved protest, whatever language the text is in', async () => {
    const saved = { id: 'protest-9', match_id: 'm1', client_uuid: 'p-uuid-1' };
    const german = {
      ...SEQUENCE_TAKEN,
      message:
        'doppelter Schlüsselwert verletzt Unique-Constraint »match_protests_client_uuid_key«',
    };
    const { service } = setup({ protests: protestTable(german, { data: saved, error: null }) });

    await expect(service.createProtest('m1', dto(), PAD)).resolves.toEqual(saved);
  });

  it('a blip on the insert is a fault in our words, sent again by the pad', async () => {
    quietFailedCalls();
    const { db, service } = setup({ protests: protestTable(FETCH_FAILED) });

    const error = await failureOf(service.createProtest('m1', dto(), PAD));

    expect(error).toEqual(new OwnWordsError('the write of match_protests: no code'));
    // No race read: only a 23505 can be the other send's row.
    expect(selectsFor(db.from, 'match_protests')).toEqual(['*', '*']);
  });

  it('another refusal of the insert is a 400 database_refused, never the database’s words', async () => {
    quietFailedCalls();
    const twoSides = {
      code: '23514',
      message: 'new row for relation "match_protests" violates check constraint',
      details: 'Failing row contains (…).',
      hint: '',
    };
    const { service } = setup({ protests: protestTable(twoSides) });

    const error = await failureOf(service.createProtest('m1', dto(), PAD));

    expect((error as BadRequestException).getResponse()).toEqual({
      code: 'database_refused',
      message: DATABASE_REFUSED_MESSAGE,
    });
  });

  it('a failed read of the saved protest is a 500 in our words, and nothing is written', async () => {
    quietFailedCalls();
    const { db, service } = setup({ protests: { data: null, error: FETCH_FAILED } });

    const error = await failureOf(service.createProtest('m1', dto(), PAD));

    expect(error).toEqual(new OwnWordsError('the read of match_protests: no code'));
    expect(db.writes).toEqual([]);
  });

  it('a blip on the read of the bout is a 500, and nothing is written', async () => {
    quietFailedCalls();
    const { db, service } = setup();
    // The bout is the door's first read; the over-Event guard reads it again after.
    const seeded = db.from.getMockImplementation()!;
    db.from.mockImplementationOnce((table: string) =>
      table === 'matches' ? supabaseChain({ data: null, error: FETCH_FAILED }) : seeded(table),
    );

    const error = await failureOf(service.createProtest('m1', dto(), PAD));

    expect(error).toEqual(new OwnWordsError('the read of matches: no code'));
    expect(db.writes).toEqual([]);
  });
});

/**
 * The pad's remembered undo reads the protests before it asks the void (`server-entries.ts`): a
 * coded 400 there is a verdict that drops the undo. A blip must be a 500, so the undo is kept.
 */
describe('the remembered undo’s reads of a protest: a blip is a 500 (1148)', () => {
  it('GET /matches/:id/protests: a blip on the list is a 500, never an empty list', async () => {
    quietFailedCalls();
    const { service } = setup({ protests: { data: null, error: FETCH_FAILED } });

    const error = await failureOf(service.listMatchProtests('m1'));

    expect(error).toEqual(new OwnWordsError('the read of match_protests: no code'));
  });

  it('PATCH /match-protests/:id/void: a blip on the read of the protest writes nothing', async () => {
    quietFailedCalls();
    const { db, service } = setup({ protests: { data: null, error: FETCH_FAILED } });

    const error = await failureOf(service.voidProtest('protest-1', { reason: 'undo' }, PAD));

    expect(error).toEqual(new OwnWordsError('the read of match_protests: no code'));
    expect(db.writes).toEqual([]);
  });

  // A 500 also for a refusal: the pad sends its undo again on a 5xx only.
  it.each([
    ['a blip', FETCH_FAILED, 'no code'],
    ['the row is gone', { code: 'PGRST116', message: 'x' }, 'not_exactly_one_row (PGRST116)'],
  ])('PATCH /match-protests/:id/void: the write fails (%s)', async (_, failed, reason) => {
    quietFailedCalls();
    const saved = { id: 'protest-1', match_id: 'm1', voided: false };
    const { service } = setup({
      protests: [
        { data: saved, error: null },
        { data: null, error: failed },
      ],
    });

    const error = await failureOf(service.voidProtest('protest-1', { reason: 'undo' }, PAD));

    expect(error).toEqual(new OwnWordsError(`the write of match_protests: ${reason}`));
  });
});
