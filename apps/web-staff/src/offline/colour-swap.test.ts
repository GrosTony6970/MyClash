import { beforeEach, describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { queueCard } from './card-queue';
import { swapColoursWhenSent } from './colour-swap';
import { db } from './db';
import { enqueue, markSynced, quarantine } from './outbox';

/**
 * A hit names a colour. The server swaps the two Fighters of a bout with every hit it holds, so a
 * red hit still on the tablet would land on the other Fighter: the swap waits for it.
 */
beforeEach(async () => {
  await Promise.all([db.outbox.clear(), db.rejected.clear(), db.synced.clear()]);
});

const redHit = (matchId: string) =>
  enqueue({
    clientUuid: `hit-${matchId}`,
    matchId,
    sequence: 1,
    type: 'clean',
    occurredAt: '2026-12-27T10:00:00.000Z',
    firstStrikerColor: 'red',
    firstStrikeValue: 1,
  });
const duelLost = (lost: 'red' | 'both') =>
  enqueue({
    kind: 'round',
    clientUuid: 'press-1',
    matchId: 'm1',
    sequence: 0,
    occurredAt: '2026-12-27T10:00:00.000Z',
    roundAction: 'end',
    round: 1,
    lost,
  });

/** Presses the swap of bout m1: what it answers, and whether anything was sent. */
async function press() {
  const send = vi.fn(async () => 'swapped');
  const answer = await swapColoursWhenSent('m1', send);
  expect(send).toHaveBeenCalledTimes(answer === 'waits' ? 0 : 1);
  return answer;
}

describe('swapColoursWhenSent', () => {
  it('waits from the tap of a hit until the server has it', async () => {
    const id = await redHit('m1');
    expect(await press()).toBe('waits');

    await markSynced(id, 'hit-m1', 'm1', 1, 'server-1');
    expect(await press()).toBe('swapped');
  });

  it('waits for a hit the server refused, which Review can send again', async () => {
    await quarantine(await redHit('m1'), 'refused');

    expect(await press()).toBe('waits');
  });

  it('waits for a duel lost by one colour, not for one that both lost', async () => {
    const id = await duelLost('red');
    expect(await press()).toBe('waits');

    await db.outbox.delete(id);
    await duelLost('both');
    expect(await press()).toBe('swapped');
  });

  it('does not wait for the hit of another bout, nor for a card, which names its Fighter', async () => {
    await redHit('m2');
    await queueCard({
      matchId: 'm1',
      sequence: 1,
      side: { kind: 'registration', id: 'reg-red' },
      directCard: 'yellow',
      reason: 'x',
    });

    expect(await db.outbox.where('matchId').equals('m1').count()).toBe(1);
    expect(await press()).toBe('swapped');
  });
});
