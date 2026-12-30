import { ALREADY_VOIDED_CODE } from '@myclash/types/already-voided';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';

import { db } from '../offline/db';
import { held, json, server, undo, uuid, voided, waiting, waits } from './clear-last.undo.fixtures';
import { settleUndone } from './settle-undone';

/**
 * Another undo lands between the pad's read of an entry and its void: the server refuses the void
 * with `already_voided`. The entry is voided, as the referee asked, so the undo is done.
 *
 * The screen said "the server refused an earlier undo", about an entry that was gone.
 */
const API_URL = 'http://localhost:4000';

beforeEach(async () => {
  await db.undone.clear();
  await db.undoNotices.clear();
  await db.outbox.clear();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const refused = (status: number, code: string) => () =>
  json(status, { status, code, detail: 'Exchange is already voided' });
const VOIDED_ALREADY = refused(400, ALREADY_VOIDED_CODE);

const ENTRIES = [
  ['hit', { hits: [[held('row-5', 5)]] }, '/exchanges/row-5/void'],
  ['card', { cards: [held('row-5', 5)] }, '/match-penalties/row-5/void'],
  ['correction', { corrections: [held('row-5', 5)] }, '/match-score-corrections/row-5/void'],
  ['protest', { protests: [held('row-5', 5)] }, '/match-protests/row-5/void'],
] as [string, Parameters<typeof server>[0], string][];

describe('an undo the tablet wrote down, of an entry voided meanwhile', () => {
  it.each(ENTRIES)('a %s: done, forgotten, and nothing is said', async (_kind, lists, path) => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await db.undone.put({ clientUuid: uuid(5), matchId: 'm1', undoneAt: Date.now() });
    const { asked } = server({ ...lists, voids: VOIDED_ALREADY });

    expect(await settleUndone(API_URL)).toEqual(new Map([[uuid(5), 'voided']]));
    expect(asked('PATCH')).toEqual([path]);
    expect(await db.undone.count()).toBe(0);
    expect(await db.undoNotices.count()).toBe(0);
    expect(warned).not.toHaveBeenCalled();
  });

  it('another refusal of the void is still a refusal', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await db.undone.put({ clientUuid: uuid(5), matchId: 'm1', undoneAt: Date.now() });
    server({ hits: [[held('row-5', 5)]], voids: refused(400, 'match_locked') });

    await settleUndone(API_URL);

    expect((await db.undoNotices.toArray()).map(({ why }) => why)).toEqual(['refused']);
  });
});

describe('"Undo last entry" over an entry voided a moment ago', () => {
  it('is done: the entry is named as any undone one', async () => {
    server({ hits: [[held('ex-5', 5)]], voids: VOIDED_ALREADY });

    await expect(undo()).resolves.toEqual(voided(5, 'ex-5'));
  });

  it('takes the tablet’s copy away too', async () => {
    await waits(5);
    server({ hits: [[held('ex-5', 5)]], voids: VOIDED_ALREADY });

    await expect(undo()).resolves.toEqual(voided(5, 'ex-5'));
    expect(await waiting()).toEqual([]);
  });

  it('an entry that is not on the server any more stays a refusal', async () => {
    server({ hits: [[held('ex-5', 5)]], voids: refused(404, 'exchange_not_found') });

    await expect(undo()).resolves.toEqual({
      kind: 'failed',
      message: 'pad.corrections.entryGone',
    });
  });
});
