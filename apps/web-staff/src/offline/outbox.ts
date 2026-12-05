/**
 * outbox.ts — IndexedDB outbox operations.
 *
 * AC:
 *   - Exchange creation writes to IndexedDB BEFORE any network call.
 *   - Outbox survives page reload (persisted in IndexedDB).
 *   - 1000 exchanges insert in <500ms locally.
 */

import { canSendAgain } from './can-send-again';
import {
  db,
  isSheetEntry,
  kindOf,
  type OutboxEntry,
  type OutboxKind,
  type RejectedEntry,
} from './db';
import { tabletTime } from './press-age';
import { keptHitOf, type KeptAnswer } from './sent-rows';
import { openRoundFor, stampsFor, type BoutSides, type RowStamps } from './queued-context';
import { sideFields, type QueuedSide } from './queued-side';

// ── Write ─────────────────────────────────────────────────────────────────────

/**
 * Enqueue an exchange in the outbox.
 * Returns the auto-incremented local id.
 * Must be called BEFORE any network attempt.
 *
 * `entry.sequence` is the bout screen's counter, which moves on only once the
 * screen has drawn again after a press. The race is two presses the counter
 * has not caught up with (a card right behind a hit): both carry the same
 * number. The store holds what was queued, so the later one gets the next
 * number here, read and written in ONE transaction.
 *
 * The row keeps the page's own clock of the tap, as a clock press does: the
 * send says how old the hit or the card is (`press-age.ts`).
 *
 * `entry.round` is the screen's open round, and the same race holds: a hit
 * right behind "Start round 2", before the screen has drawn round 2. So the
 * round written is the larger of the screen's and the round the bout's newest
 * queued "Start round" opens, read in the same transaction.
 *
 * A card's or a protest's side comes as one `QueuedSide`: one field is written (`sideFields`).
 *
 * Who is on at the tap (slice 2b, call 6) is read here too, never handed in: a hit names the
 * teams of its bout (`sides`), and `stampsFor` reads who is on for each in this transaction.
 */
export async function enqueue({
  side,
  sides,
  ...entry
}: Omit<
  OutboxEntry,
  | 'id'
  | 'createdAt'
  | 'attempts'
  | 'lastError'
  | 'pressedPerf'
  | 'pressOrigin'
  | 'registrationId'
  | 'teamId'
  | keyof RowStamps
> & { side?: QueuedSide; sides?: BoutSides }): Promise<number> {
  const at = tabletTime();
  return db.transaction('rw', db.outbox, db.synced, db.reads, async () =>
    db.outbox.add({
      ...entry,
      ...(side ? sideFields(side) : {}),
      ...(entry.round === undefined ? {} : { round: await openRoundFor(entry) }),
      ...(await stampsFor(entry, side, sides)),
      pressedPerf: at.page,
      pressOrigin: at.origin,
      sequence: Math.max(entry.sequence, await nextSequence(entry.matchId)),
      createdAt: Date.now(),
      attempts: 0,
    }),
  );
}

// ── Read ──────────────────────────────────────────────────────────────────────

/** All pending entries for a match, ordered by id (insertion order). */
export async function getPendingForMatch(matchId: string): Promise<OutboxEntry[]> {
  return db.outbox.where('matchId').equals(matchId).sortBy('id');
}

/** All pending entries across all matches, ordered by id. */
export async function getAllPending(): Promise<OutboxEntry[]> {
  return db.outbox.orderBy('id').toArray();
}

/** Count of pending entries for a match. */
export async function pendingCount(matchId: string): Promise<number> {
  return db.outbox.where('matchId').equals(matchId).count();
}

/** Total pending count across all matches. */
export async function totalPendingCount(): Promise<number> {
  return db.outbox.count();
}

// ── Update ────────────────────────────────────────────────────────────────────

/** Mark a sync attempt as failed — increment attempts, store error. */
export async function markFailed(id: number, error: string): Promise<void> {
  await db.outbox
    .where('id')
    .equals(id)
    .modify((entry) => {
      entry.attempts += 1;
      entry.lastError = error;
    });
}

// ── Delete ────────────────────────────────────────────────────────────────────

/**
 * Remove an entry from the outbox after successful sync. Also writes to the `synced` table for
 * reconciliation, with the tap time (`occurredAt`): a change of fighter reads it, not the send's.
 * And what the swap counter reads of a hit (`keptHitOf`), in this one transaction.
 */
export async function markSynced(
  id: number,
  clientUuid: string,
  matchId: string,
  sequence: number,
  serverId: string,
  occurredAt?: string,
  answer: KeptAnswer = {},
): Promise<void> {
  await db.transaction('rw', db.outbox, db.synced, async () => {
    const row = await db.outbox.get(id);
    await db.outbox.delete(id);
    const hit = row ? keptHitOf(row, answer) : null;
    const { page, origin } = tabletTime();
    await db.synced.put({
      clientUuid,
      matchId,
      sequence,
      serverId,
      syncedAt: Date.now(),
      ...(occurredAt === undefined ? {} : { occurredAt }),
      ...(hit && { sent: hit, sentAt: { page, origin } }),
    });
  });
}

/** Remove all outbox entries for a match (e.g. match voided). */
export async function clearMatch(matchId: string): Promise<void> {
  await db.outbox.where('matchId').equals(matchId).delete();
}

/**
 * The send's claim of one row, just before its POST: the row is read again and
 * the claim noted in ONE write transaction. False when the undo removed the
 * row since the send listed it: it must not go.
 */
export async function claimForSend(id: number, note: (id: number) => void): Promise<boolean> {
  return db.transaction('rw', db.outbox, async () => {
    if (!(await db.outbox.get(id))) return false;
    note(id);
    return true;
  });
}

/** What the undo found on the tablet for one entry. */
export type OffTablet = 'removed' | 'on-its-way' | { landed: string };

/**
 * Take one hit or card off the tablet: the tablet's half of the referee's undo
 * (rulings 317, 318, 350). Found by its uuid, not its row id: a Retry puts a
 * held entry back in the queue under a new one.
 *
 * `landed`: the server took it, under that id. `on-its-way`: its POST is out,
 * and a row deleted now would be on the server with the referee believing it
 * gone, so the caller waits for its answer. Else it is deleted where it waits
 * (the queue) or where it is held (the server refused it), and written down
 * in `undone`: a failed send is not proof the server took nothing, an answer
 * can be lost on the way back, so the server is asked for it later.
 *
 * The races are the send's claim (`claimForSend`) and its filing
 * (`markSynced`, `quarantine`). All are write transactions over tables this
 * one holds, so the store runs each wholly before or wholly after it: this
 * sees the claim or the send sees the delete, and an entry filed as taken is
 * never read as "still waits".
 */
export async function takeOffTablet(
  entry: Pick<OutboxEntry, 'clientUuid' | 'matchId'>,
  isOnItsWay: (id: number) => boolean,
): Promise<OffTablet> {
  return db.transaction('rw', db.outbox, db.synced, db.rejected, db.undone, async () => {
    const landed = await db.synced.get(entry.clientUuid);
    if (landed) return { landed: landed.serverId };
    const waiting = await db.outbox.where('clientUuid').equals(entry.clientUuid).first();
    if (waiting?.id !== undefined) {
      if (isOnItsWay(waiting.id)) return 'on-its-way';
      await db.outbox.delete(waiting.id);
    } else {
      await db.rejected.where('clientUuid').equals(entry.clientUuid).delete();
    }
    await db.undone.put({
      clientUuid: entry.clientUuid,
      matchId: entry.matchId,
      undoneAt: Date.now(),
    });
    return 'removed';
  });
}

/**
 * Move an entry the server REFUSED (a 400, a 409, a 403) out of the outbox and into
 * `rejected`, keeping the payload and recording why.
 *
 * This replaces a hard delete. The delete existed to stop a permanently-failing
 * entry blocking an in-order queue — moving the row achieves that identically,
 * and stops a scored hit being destroyed on the way. Nothing is written to
 * `synced`: it never reached the server.
 *
 * A 400 is NOT proof that a retry can never succeed. A stale sequence, a locked
 * match and a round awaiting advance all clear on their own; only the payload
 * as-sent is known to be unacceptable. See `retryRejected` in sync.ts.
 */
export async function quarantine(id: number, reason: string, code?: string): Promise<void> {
  await db.transaction('rw', db.outbox, db.rejected, async () => {
    const entry = await db.outbox.get(id);
    if (!entry) return;
    const { id: _outboxId, ...payload } = entry;
    await db.rejected.add({
      ...payload,
      rejectedReason: reason,
      ...(code ? { rejectedCode: code } : {}),
      rejectedAt: Date.now(),
      // Its place in the queue, for a Retry (`backInQueue`).
      outboxId: id,
    });
    await db.outbox.delete(id);
  });
}

/**
 * A held entry as the row that goes back in the queue, at the place it had.
 * The rows of a bout go to the server in the order they were made: a press has
 * rows waiting behind it, and a hit put at the end would land behind an End of
 * its bout pressed after it, on a bout the server has completed without it. A
 * hit or a card takes a new sequence; a press keeps the sequence of a press
 * (0). A row held before it knew its place goes to the end.
 */
function backInQueue(held: RejectedEntry, sequence: number): OutboxEntry {
  const {
    id: _id,
    rejectedReason: _reason,
    rejectedCode: _code,
    rejectedAt: _at,
    lastError: _err,
    outboxId,
    ...payload
  } = held;
  const place = outboxId === undefined ? {} : { id: outboxId };
  if (isSheetEntry(held)) return { ...payload, ...place, sequence, attempts: 0 };
  return { ...payload, ...place, attempts: 0 };
}

/** Every quarantined entry, oldest first. */
export async function getRejected(): Promise<RejectedEntry[]> {
  return db.rejected.orderBy('id').toArray();
}

/** How many exchanges the server has refused and nobody has dealt with yet. */
export async function rejectedCount(): Promise<number> {
  return db.rejected.count();
}

/**
 * Put every quarantined entry a new send can cure back in the outbox to be
 * tried again. One that can never pass stays held (ruling 291).
 *
 * Sequences are re-derived per match, because the most common reason a retry
 * would fail again is the sequence the entry was rejected with. `attempts` and
 * `lastError` reset — this is a fresh attempt, initiated by the operator.
 *
 * In the order the hits were SCORED, not the order they were held: a Retry of
 * one hit that is refused again holds it last, and a bout's hits would go to
 * the server in another order. `createdAt` rides through every move.
 */
export async function requeueRejected(): Promise<number> {
  const curable = (await getRejected()).filter(canSendAgain);
  const entries = curable.sort((a, b) => a.createdAt - b.createdAt);
  if (entries.length === 0) return 0;

  const nextByMatch = new Map<string, number>();
  for (const matchId of new Set(entries.map((e) => e.matchId))) {
    nextByMatch.set(matchId, await nextSequence(matchId));
  }

  await db.transaction('rw', db.outbox, db.rejected, async () => {
    for (const entry of entries) {
      // Listed outside this transaction: the undo may have removed it since.
      if (entry.id === undefined || !(await db.rejected.get(entry.id))) continue;
      const sequence = nextByMatch.get(entry.matchId) ?? entry.sequence;
      // A press takes no number of the bout's sequence.
      if (isSheetEntry(entry)) nextByMatch.set(entry.matchId, sequence + 1);
      await db.outbox.add(backInQueue(entry, sequence));
      await db.rejected.delete(entry.id);
    }
  });

  return entries.length;
}

/**
 * Put ONE quarantined entry back in the outbox.
 *
 * Same sequence re-derivation as {@link requeueRejected} — the sequence an
 * entry was rejected with is the single most likely reason it would be rejected
 * again, so a retry must never replay the old one.
 *
 * False when the id is gone (another tab dealt with it: a stale inbox cannot double-queue a hit),
 * and, the row left held, when no new send can save it (`canSendAgain`; ruling 291, Call 17).
 */
export async function requeueRejectedEntry(id: number): Promise<boolean> {
  const entry = await db.rejected.get(id);
  if (!entry || !canSendAgain(entry)) return false;

  // Read the next sequence BEFORE opening the transaction: nextSequence reads
  // outbox + synced, and Dexie would have to join those tables into this
  // transaction's scope for a read inside it.
  const sequence = await nextSequence(entry.matchId);

  return db.transaction('rw', db.outbox, db.rejected, async () => {
    // Re-read inside the transaction — between the get above and here, another
    // tab may have requeued or discarded this row.
    const current = await db.rejected.get(id);
    if (!current) return false;
    await db.outbox.add(backInQueue(current, sequence));
    await db.rejected.delete(id);
    return true;
  });
}

/**
 * Drop a quarantined entry for good.
 *
 * This DESTROYS a hit a referee scored, which is exactly what the rejected
 * table exists to prevent — so it is not a cleanup convenience. It is the exit
 * for the one case retrying cannot fix: the operator has already re-entered the
 * exchange by hand, and the held copy is now a duplicate keeping the sync bar
 * red. Callers must confirm before calling it.
 *
 * Answers what kind of row it was, or null for a row already gone. A discarded
 * row frees the rows of its bout that waited behind it: the engine asks
 * `holdsBack` first, and sends them.
 */
export async function discardRejected(id: number): Promise<OutboxKind | null> {
  return db.transaction('rw', db.rejected, async () => {
    const held = await db.rejected.get(id);
    await db.rejected.delete(id);
    return held ? kindOf(held) : null;
  });
}

// ── Sequence ──────────────────────────────────────────────────────────────────

/**
 * Next sequence number for a match.
 * = max(outbox sequences, synced sequences) + 1, or 1 if none.
 * Monotonically increasing even across reloads.
 *
 * Spans BOTH kinds, because the outbox holds both and the counter is shared:
 * `exchanges` and `match_penalties` each have their own
 * UNIQUE(match_id, sequence), so one series across the two never collides and
 * is what orders the unified timeline. Since penalties joined the queue this
 * also fixes the reload seed — a queued card used to be invisible to it.
 */
export async function nextSequence(matchId: string): Promise<number> {
  const [outboxEntries, syncedEntries] = await Promise.all([
    db.outbox.where('matchId').equals(matchId).toArray(),
    db.synced.where('matchId').equals(matchId).toArray(),
  ]);

  const outboxMax = outboxEntries.reduce((m, e) => Math.max(m, e.sequence), 0);
  const syncedMax = syncedEntries.reduce((m, e) => Math.max(m, e.sequence), 0);

  return Math.max(outboxMax, syncedMax) + 1;
}

// ── Bulk insert (perf test helper) ────────────────────────────────────────────

/**
 * Bulk-insert N entries. Used by tests to verify <500ms for 1000 inserts.
 * Not used in production flow.
 */
export async function bulkEnqueue(
  entries: Array<Omit<OutboxEntry, 'id' | 'createdAt' | 'attempts' | 'lastError'>>,
): Promise<void> {
  const now = Date.now();
  await db.outbox.bulkAdd(entries.map((e) => ({ ...e, createdAt: now, attempts: 0 })));
}
