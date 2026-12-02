/**
 * The bout's run mark (slice 2b, call 5; ruling 1226): `runs/<matchId>` holds the outbox id of the
 * last Start or Resume tapped on this tablet, written with the press row in ONE transaction. A
 * change of fighter made after it is a new one. `forgetBout` takes it with the bout's copy.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from './db';
import { forgetBout } from './kept-bout';
import { lastRunKey, lastRunOf } from './press-queue';
import { clearAll } from './sync.lineup.fixtures';
import { addPress } from './sync.press.fixtures';

beforeEach(clearAll);
afterEach(() => vi.restoreAllMocks());

describe('the run mark', () => {
  it('a Start and a Resume write it: the press row’s own outbox id', async () => {
    const start = await addPress('start', 'm1', 0);
    expect(await lastRunOf('m1')).toBe(start.id);

    const resume = await addPress('resume', 'm1', 40);
    expect(await lastRunOf('m1')).toBe(resume.id);
    expect(await lastRunOf('m2'), 'another bout has none').toBeUndefined();
  });

  it('a Halt and an End leave it as it was', async () => {
    const start = await addPress('start', 'm1', 0);
    await addPress('halt', 'm1', 30);
    await addPress('end', 'm1', 31);

    expect(await lastRunOf('m1')).toBe(start.id);
  });

  it('is written in the press row’s own transaction: a press that throws writes neither', async () => {
    const transaction = vi.spyOn(db, 'transaction');
    await addPress('start', 'm1', 0);
    expect(transaction).toHaveBeenCalledWith('rw', db.outbox, db.reads, expect.any(Function));
    await db.outbox.clear();
    await db.reads.clear();

    vi.spyOn(db.reads, 'put').mockImplementation(() => {
      throw new Error('the store is full');
    });
    await expect(addPress('resume', 'm1', 40)).rejects.toThrow('the store is full');

    expect(await db.outbox.count(), 'no press row').toBe(0);
    expect(await db.reads.get(lastRunKey('m1')), 'no mark').toBeUndefined();
  });

  it('forgetBout takes it with the bout’s copy', async () => {
    await addPress('start', 'm1', 0);
    await addPress('start', 'm2', 0);

    await forgetBout('m1');

    expect(await lastRunOf('m1')).toBeUndefined();
    expect(await lastRunOf('m2')).toBeDefined();
  });
});
