import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import 'fake-indexeddb/auto';
import { queueCard } from './card-queue';
import { db } from './db';
import { enqueue, markSynced, quarantine } from './outbox';
import { holdsUnsentHit } from './unsent-hits';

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

describe('holdsUnsentHit', () => {
  it('is true from the tap until the server has the hit', async () => {
    const id = await redHit('m1');
    expect(await holdsUnsentHit('m1')).toBe(true);

    await markSynced(id, 'hit-m1', 'm1', 1, 'server-1');
    expect(await holdsUnsentHit('m1')).toBe(false);
  });

  it('is true for a hit the server refused, which Review can send again', async () => {
    const id = await redHit('m1');
    await quarantine(id, 'refused');

    expect(await holdsUnsentHit('m1')).toBe(true);
  });

  it('is false for the hit of another bout, and for a card, which names its Fighter', async () => {
    await redHit('m2');
    await queueCard({
      matchId: 'm1',
      sequence: 1,
      side: { kind: 'registration', id: 'reg-red' },
      directCard: 'yellow',
      reason: 'x',
    });

    expect(await db.outbox.where('matchId').equals('m1').count()).toBe(1);
    expect(await holdsUnsentHit('m1')).toBe(false);
  });

  it('is asked at the press of the colour swap, before anything is sent', () => {
    const drawer = readFileSync(
      join(__dirname, '..', 'components', 'MatchCorrectionsDrawer.tsx'),
      'utf8',
    );
    const swap = drawer.slice(drawer.indexOf('async function swapColours'));
    expect(swap.indexOf('await holdsUnsentHit(matchId)')).toBeGreaterThan(0);
    expect(swap.indexOf('await holdsUnsentHit(matchId)')).toBeLessThan(
      swap.indexOf('/swap-fighter-color'),
    );
    expect(drawer.match(/swap-fighter-color/g)).toHaveLength(1);
    expect(drawer).toContain('onClick={() => void swapColours()}');
  });
});
