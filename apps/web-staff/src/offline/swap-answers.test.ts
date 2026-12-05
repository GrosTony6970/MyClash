/**
 * The swaps answered on this tablet (slice 3a, calls 12 and 13; ruling 1235): per bout, the highest
 * k answered per team and period, in `reads` under `swap-answers/<matchId>`. Written as a max-merge
 * in one transaction; forgotten by the bout's Start, in the press row's own transaction, and with
 * the bout's copy; written by a change of fighter in the change's own transaction.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from './db';
import { forgetBout, keepList } from './kept-bout';
import { queueLineup } from './lineup-queue';
import { answerSwap, swapAnswersKey, swapAnswersOf } from './swap-answers';
import { ANNA, LYON, clearAll } from './sync.lineup.fixtures';
import { AT_TEN, BOUT, addPress } from './sync.press.fixtures';

beforeEach(clearAll);
afterEach(() => vi.restoreAllMocks());

const R1 = `${LYON}:r1:s0`;
const PARIS_R1 = 'team-paris:r1:s0';

/** The official picks Anna for Lyon, answering `answer`. */
const pickAnna = (answer?: { key: string; k: number }) =>
  queueLineup(
    {
      matchId: 'm1',
      bout: BOUT,
      teamIds: [LYON, 'team-paris'],
      pick: { teamId: LYON, teamName: 'Lyon', ...ANNA },
      answer,
    },
    AT_TEN,
  );

describe('answerSwap', () => {
  it('keeps the higher k: 2 then 1 stays 2', async () => {
    await answerSwap('m1', [{ key: R1, k: 2 }]);
    await answerSwap('m1', [{ key: R1, k: 1 }]);

    expect(await swapAnswersOf('m1')).toEqual({ [R1]: 2 });
  });

  it('two writes in parallel: the higher k wins, and no key is lost', async () => {
    await Promise.all([
      answerSwap('m1', [{ key: R1, k: 3 }]),
      answerSwap('m1', [{ key: R1, k: 2 }]),
      answerSwap('m1', [{ key: PARIS_R1, k: 1 }]),
    ]);

    expect(await swapAnswersOf('m1')).toEqual({ [R1]: 3, [PARIS_R1]: 1 });
  });

  it('answers both sides at once, and each bout keeps its own', async () => {
    await answerSwap('m1', [
      { key: R1, k: 1 },
      { key: PARIS_R1, k: 2 },
    ]);

    expect(await swapAnswersOf('m1')).toEqual({ [R1]: 1, [PARIS_R1]: 2 });
    expect(await swapAnswersOf('m2'), 'another bout has none').toEqual({});
  });

  it('the answers survive a reload', async () => {
    await answerSwap('m1', [{ key: R1, k: 1 }]);

    db.close();
    await db.open();

    expect(await swapAnswersOf('m1')).toEqual({ [R1]: 1 });
  });
});

describe('a Start forgets them (call 13)', () => {
  it('a Start of the bout deletes its answers, and leaves another bout’s', async () => {
    await answerSwap('m1', [{ key: R1, k: 1 }]);
    await answerSwap('m2', [{ key: R1, k: 1 }]);

    await addPress('start', 'm1', 0);

    expect(await swapAnswersOf('m1')).toEqual({});
    expect(await swapAnswersOf('m2')).toEqual({ [R1]: 1 });
  });

  it('a Resume, a Halt and an End leave them', async () => {
    await answerSwap('m1', [{ key: R1, k: 1 }]);

    await addPress('resume', 'm1', 10);
    await addPress('halt', 'm1', 20);
    await addPress('end', 'm1', 30);

    expect(await swapAnswersOf('m1')).toEqual({ [R1]: 1 });
  });

  it('in the press row’s own transaction: a Start that throws writes neither', async () => {
    await answerSwap('m1', [{ key: R1, k: 1 }]);
    vi.spyOn(db.reads, 'delete').mockImplementation(() => {
      throw new Error('the store is full');
    });

    await expect(addPress('start', 'm1', 0)).rejects.toThrow('the store is full');

    expect(await db.outbox.count(), 'no press row').toBe(0);
    expect(await swapAnswersOf('m1'), 'the answers stay').toEqual({ [R1]: 1 });
  });
});

describe('forgetBout', () => {
  it('deletes the bout’s answers with its copy', async () => {
    await answerSwap('m1', [{ key: R1, k: 1 }]);
    await answerSwap('m2', [{ key: R1, k: 1 }]);

    await forgetBout('m1');

    expect(await db.reads.get(swapAnswersKey('m1'))).toBeUndefined();
    expect(await swapAnswersOf('m2')).toEqual({ [R1]: 1 });
  });
});

describe('queueLineup with an answer (the change and its answer: one transaction)', () => {
  it('writes the answer with the change', async () => {
    const row = await pickAnna({ key: R1, k: 1 });

    expect(row?.lineup).toMatchObject({ teamId: LYON, ...ANNA });
    expect(await swapAnswersOf('m1')).toEqual({ [R1]: 1 });
  });

  it('writes the answer when the pick is who is on already, and writes no row', async () => {
    await keepList('m1', 'lineups', [
      {
        id: 'lu-1',
        teamId: LYON,
        turn: 1,
        ...ANNA,
        removed: false,
        occurredAt: '2026-10-10T09:59:00.000Z',
        recordedAt: '2026-10-10T09:59:00.000Z',
        voided: false,
      },
    ]);

    expect(await pickAnna({ key: R1, k: 2 })).toBeNull();

    expect(await db.outbox.count()).toBe(0);
    expect(await swapAnswersOf('m1')).toEqual({ [R1]: 2 });
  });

  it('keeps the higher k, as every writer of the answers', async () => {
    await answerSwap('m1', [{ key: R1, k: 3 }]);

    await pickAnna({ key: R1, k: 2 });

    expect(await swapAnswersOf('m1')).toEqual({ [R1]: 3 });
  });

  it('a change the store refuses writes no answer', async () => {
    vi.spyOn(db.outbox, 'add').mockImplementation(() => {
      throw new Error('the store is full');
    });

    await expect(pickAnna({ key: R1, k: 1 })).rejects.toThrow('the store is full');

    expect(await db.reads.get(swapAnswersKey('m1'))).toBeUndefined();
  });

  it('with no answer, writes none', async () => {
    await pickAnna();

    expect(await db.reads.get(swapAnswersKey('m1'))).toBeUndefined();
  });
});
