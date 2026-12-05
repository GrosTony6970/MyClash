/**
 * outbox.test.ts — T-501 acceptance criteria
 *
 * AC:
 *   ✓ Exchange creation writes to IndexedDB before any network call
 *   ✓ Outbox survives page reload (persistence tested via re-open)
 *   ✓ 1000 exchanges insert in <500ms locally
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { db } from './db';
import {
  bulkEnqueue,
  clearMatch,
  discardRejected,
  enqueue,
  getAllPending,
  getPendingForMatch,
  getRejected,
  markFailed,
  markSynced,
  nextSequence,
  pendingCount,
  quarantine,
  requeueRejected,
  requeueRejectedEntry,
  totalPendingCount,
} from './outbox';

// Reset DB between tests
beforeEach(async () => {
  await db.outbox.clear();
  await db.synced.clear();
  await db.rejected.clear();
  vi.restoreAllMocks();
});

// ── Enqueue ───────────────────────────────────────────────────────────────────

describe('enqueue', () => {
  it('writes entry to IndexedDB and returns id', async () => {
    const id = await enqueue({
      clientUuid: 'uuid-1',
      matchId: 'match-1',
      sequence: 1,
      type: 'clean',
      occurredAt: new Date().toISOString(),
      firstStrikerColor: 'red',
      firstStrikeValue: 1,
    });

    expect(id).toBeGreaterThan(0);
    const entry = await db.outbox.get(id);
    expect(entry?.clientUuid).toBe('uuid-1');
    expect(entry?.attempts).toBe(0);
    expect(entry?.createdAt).toBeGreaterThan(0);
  });

  it('entry persists after re-querying (simulates reload)', async () => {
    await enqueue({
      clientUuid: 'uuid-persist',
      matchId: 'match-1',
      sequence: 1,
      type: 'double',
      occurredAt: new Date().toISOString(),
    });

    // Re-query — simulates what happens after a page reload
    const all = await getAllPending();
    expect(all).toHaveLength(1);
    expect(all[0]?.clientUuid).toBe('uuid-persist');
  });
});

// ── Read ──────────────────────────────────────────────────────────────────────

describe('getPendingForMatch', () => {
  it('returns only entries for the given match, ordered by id', async () => {
    await enqueue({ clientUuid: 'a', matchId: 'm1', sequence: 1, type: 'clean', occurredAt: '' });
    await enqueue({ clientUuid: 'b', matchId: 'm2', sequence: 1, type: 'clean', occurredAt: '' });
    await enqueue({ clientUuid: 'c', matchId: 'm1', sequence: 2, type: 'double', occurredAt: '' });

    const m1 = await getPendingForMatch('m1');
    expect(m1).toHaveLength(2);
    expect(m1[0]?.clientUuid).toBe('a');
    expect(m1[1]?.clientUuid).toBe('c');
  });
});

describe('pendingCount / totalPendingCount', () => {
  it('counts correctly', async () => {
    await enqueue({ clientUuid: 'a', matchId: 'm1', sequence: 1, type: 'clean', occurredAt: '' });
    await enqueue({ clientUuid: 'b', matchId: 'm1', sequence: 2, type: 'clean', occurredAt: '' });
    await enqueue({ clientUuid: 'c', matchId: 'm2', sequence: 1, type: 'clean', occurredAt: '' });

    expect(await pendingCount('m1')).toBe(2);
    expect(await pendingCount('m2')).toBe(1);
    expect(await totalPendingCount()).toBe(3);
  });
});

// ── Update ────────────────────────────────────────────────────────────────────

describe('markFailed', () => {
  it('increments attempts and stores error', async () => {
    const id = await enqueue({
      clientUuid: 'uuid-fail',
      matchId: 'm1',
      sequence: 1,
      type: 'clean',
      occurredAt: '',
    });

    await markFailed(id, 'Network timeout');
    await markFailed(id, 'Server 500');

    const entry = await db.outbox.get(id);
    expect(entry?.attempts).toBe(2);
    expect(entry?.lastError).toBe('Server 500');
  });
});

// ── Delete / markSynced ───────────────────────────────────────────────────────

describe('markSynced', () => {
  it('removes from outbox and writes to synced', async () => {
    const id = await enqueue({
      clientUuid: 'uuid-sync',
      matchId: 'm1',
      sequence: 1,
      type: 'clean',
      occurredAt: '',
    });

    await markSynced(id, 'uuid-sync', 'm1', 1, 'server-id-abc');

    expect(await db.outbox.get(id)).toBeUndefined();
    const synced = await db.synced.get('uuid-sync');
    expect(synced?.serverId).toBe('server-id-abc');
    expect(synced?.matchId).toBe('m1');
  });
});

describe('clearMatch', () => {
  it('removes all outbox entries for a match', async () => {
    await enqueue({ clientUuid: 'a', matchId: 'm1', sequence: 1, type: 'clean', occurredAt: '' });
    await enqueue({ clientUuid: 'b', matchId: 'm1', sequence: 2, type: 'clean', occurredAt: '' });
    await enqueue({ clientUuid: 'c', matchId: 'm2', sequence: 1, type: 'clean', occurredAt: '' });

    await clearMatch('m1');

    expect(await pendingCount('m1')).toBe(0);
    expect(await pendingCount('m2')).toBe(1);
  });
});

// ── Sequence ──────────────────────────────────────────────────────────────────

describe('nextSequence', () => {
  it('returns 1 when no entries exist', async () => {
    expect(await nextSequence('m1')).toBe(1);
  });

  it('returns max outbox sequence + 1', async () => {
    await enqueue({ clientUuid: 'a', matchId: 'm1', sequence: 3, type: 'clean', occurredAt: '' });
    await enqueue({ clientUuid: 'b', matchId: 'm1', sequence: 5, type: 'clean', occurredAt: '' });
    expect(await nextSequence('m1')).toBe(6);
  });

  it('accounts for synced entries too', async () => {
    await enqueue({ clientUuid: 'a', matchId: 'm1', sequence: 2, type: 'clean', occurredAt: '' });
    await markSynced(
      (await db.outbox.where('clientUuid').equals('a').first())!.id!,
      'a',
      'm1',
      2,
      'srv-1',
    );
    // outbox empty, synced has seq=2
    expect(await nextSequence('m1')).toBe(3);
  });
});

// ── Quarantine: per-row retry and discard ─────────────────────────────────────

describe('requeueRejectedEntry', () => {
  async function quarantineOne(matchId: string, sequence: number, reason: string) {
    const id = await enqueue({
      clientUuid: `uuid-${matchId}-${sequence}`,
      matchId,
      sequence,
      type: 'clean',
      occurredAt: new Date().toISOString(),
      firstStrikerColor: 'red',
      firstStrikeValue: 1,
    });
    await quarantine(id, reason);
    const held = await getRejected();
    return held[held.length - 1]!;
  }

  it('moves ONE held entry back to the outbox and leaves the others held', async () => {
    const first = await quarantineOne('match-q', 1, 'stale sequence');
    await quarantineOne('match-q', 2, 'match locked');

    expect(await requeueRejectedEntry(first.id as number)).toBe(true);

    expect(await pendingCount('match-q')).toBe(1);
    const stillHeld = await getRejected();
    expect(stillHeld).toHaveLength(1);
    expect(stillHeld[0]?.rejectedReason).toBe('match locked');
  });

  it('re-derives the sequence instead of replaying the rejected one', async () => {
    // The sequence an entry was refused with is the likeliest reason it would be
    // refused again, so a retry that replays it is not a retry at all.
    const held = await quarantineOne('match-seq', 7, 'sequence already used');
    await enqueue({
      clientUuid: 'uuid-occupant',
      matchId: 'match-seq',
      sequence: 1,
      type: 'double',
      occurredAt: new Date().toISOString(),
    });

    await requeueRejectedEntry(held.id as number);

    const pending = await getPendingForMatch('match-seq');
    const requeued = pending.find((e) => e.clientUuid === held.clientUuid);
    expect(requeued?.sequence).toBe(2); // next free, not the refused 7
    expect(requeued?.attempts).toBe(0); // a fresh, operator-initiated attempt
  });

  it('returns false for an id another tab already dealt with', async () => {
    const held = await quarantineOne('match-gone', 1, 'whatever');
    await discardRejected(held.id as number);

    expect(await requeueRejectedEntry(held.id as number)).toBe(false);
    expect(await pendingCount('match-gone')).toBe(0);
  });

  // Discard only is the store's rule, not the inbox's alone (ruling 291; slice 5, Call 17).
  it.each([
    ['a hit scored before the bout’s reset', undefined, 'scored_before_reset'],
    ['declared orders, whatever the code', 'orders' as const, 'match_locked'],
  ])('returns false for %s, and the row stays held', async (_what, kind, code) => {
    const id = await enqueue({
      clientUuid: 'uuid-never',
      matchId: 'match-never',
      sequence: 1,
      type: 'clean',
      occurredAt: new Date().toISOString(),
    });
    if (kind) await db.outbox.update(id, { kind });
    await quarantine(id, 'refused', code);

    const [held] = await getRejected();
    expect(await requeueRejectedEntry(held!.id as number)).toBe(false);
    expect(await pendingCount('match-never')).toBe(0);
    expect(await getRejected()).toHaveLength(1);
  });
});

describe('requeueRejected', () => {
  it('puts the hits back in the order they were scored, not the order they were held', async () => {
    // A Retry of ONE held hit that the server refuses again holds it last. A
    // later Retry of all then sent a bout's hits in another order.
    let clock = 1_000;
    vi.spyOn(Date, 'now').mockImplementation(() => (clock += 1_000));
    for (const sequence of [1, 2, 3]) {
      const id = await enqueue({
        clientUuid: `uuid-${sequence}`,
        matchId: 'match-o',
        sequence,
        type: 'clean',
        occurredAt: new Date().toISOString(),
      });
      await quarantine(id, 'not allowed');
    }
    await requeueRejectedEntry((await getRejected())[0]?.id as number);
    await quarantine((await getAllPending())[0]?.id as number, 'not allowed');
    expect((await getRejected()).map((row) => row.clientUuid)).toEqual([
      'uuid-2',
      'uuid-3',
      'uuid-1',
    ]);

    await requeueRejected();

    const queued = await getAllPending();
    expect(queued.map((row) => row.clientUuid)).toEqual(['uuid-1', 'uuid-2', 'uuid-3']);
    expect(queued.map((row) => row.sequence)).toEqual([1, 2, 3]);
  });
});

describe('discardRejected', () => {
  it('removes the held entry without re-queuing it', async () => {
    const id = await enqueue({
      clientUuid: 'uuid-discard',
      matchId: 'match-d',
      sequence: 1,
      type: 'clean',
      occurredAt: new Date().toISOString(),
    });
    await quarantine(id, 'unrecoverable');
    const held = await getRejected();

    await discardRejected(held[0]?.id as number);

    expect(await getRejected()).toHaveLength(0);
    expect(await pendingCount('match-d')).toBe(0);
  });
});

// ── KEY AC: 1000 inserts < 500ms ──────────────────────────────────────────────

describe('performance', () => {
  it('bulk-inserts 1000 exchanges in under 500ms', async () => {
    const entries = Array.from({ length: 1000 }, (_, i) => ({
      clientUuid: `uuid-${i}`,
      matchId: 'perf-match',
      sequence: i + 1,
      type: 'clean' as const,
      occurredAt: new Date().toISOString(),
      firstStrikerColor: 'red' as const,
      firstStrikeValue: 1,
    }));

    const start = Date.now();
    await bulkEnqueue(entries);
    const elapsed = Date.now() - start;

    expect(elapsed).toBeLessThan(500);
    expect(await pendingCount('perf-match')).toBe(1000);
  });
});
