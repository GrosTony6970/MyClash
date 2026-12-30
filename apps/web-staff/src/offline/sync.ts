/**
 * sync.ts — T-503: Background sync engine
 *
 * Drains the IndexedDB outbox to the server in insertion order.
 * Server idempotency on client_uuid means retries are safe.
 *
 * AC:
 *   - Reconnect → pending exchanges drain in order (by outbox id)
 *   - Server idempotency on client_uuid confirmed
 *   - UI shows pending count, syncing indicator, error state
 */

import {
  claimForSend,
  discardRejected,
  getAllPending,
  getRejected,
  markFailed,
  markSynced,
  nextSequence,
  quarantine,
  rejectedCount,
  requeueRejected,
  requeueRejectedEntry,
  totalPendingCount,
} from './outbox';
import { sideOnWire } from './queued-side';
import { fetchRenewingLogin } from '@myclash/api-client';
import { MATCH_NOT_FOUND_CODE } from '@myclash/types/match-not-found';
import type { LineupRow } from '@myclash/types/lineups';
import {
  callerRefusalOf,
  hearCallerRefusals,
  noteCallerRefused,
  noteCallerTaken,
  tellSessionEnded,
  type CallerRefusal,
} from './caller-refusal';
import { canSendAgain } from './can-send-again';
import { holdsItsBout, isSheetEntry, isTap, kindOf, type OutboxEntry, type RoundPress } from './db';
import { isDrillActive } from './drill';
import {
  classifySyncFailure,
  isMadeUpAnswer,
  offlineResponse,
  type FailureBody,
} from './failure-kind';
import {
  boutsBehindHeldRow,
  discardBoutOf,
  dropSentPress,
  freeToSend,
  holdsBack,
  holdsPress,
  judgeStarts,
  unjudgedStartsOf,
} from './press-queue';
import {
  BoutOrder,
  CLOCK_ROW_COLLIDED,
  postLevelPress,
  postPress,
  postRoundPress,
  sentAtOf,
  type Waits,
} from './press-send';
import { clockOnWire } from './clock-on-wire';
import { correctionBody } from './correction-queue';
import { isQueuedLineup } from './kept-lineups';
import { keepSentLineup } from './lineup-queue';
import { postLineup } from './lineup-send';
import { keepSentOrders, postOrders, type OrdersAnswer } from './orders-send';
import { takeBack, type TakenBack } from './take-back';
import { keepTabletStorageOnce } from './keep-storage';

// ── Types ─────────────────────────────────────────────────────────────────────

/**
 * `signed-out`: the server answered a queued hit with 401. Nothing is refused
 * and nothing is lost; the queue waits until somebody signs in (ruling 241).
 * A `CallerRefusal`: the server refused it for who sends it, and the queue
 * waits the same way (rulings 244, 245). A press sent at once and refused
 * that way gives the same status with no hit queued (ruling 311).
 * `maintenance`: read-only mode is on, and the queue waits for its end
 * (ruling 335).
 */
export type SyncStatus =
  'idle' | 'syncing' | 'offline' | 'maintenance' | 'error' | 'signed-out' | CallerRefusal;

export interface SyncState {
  status: SyncStatus;
  pendingCount: number;
  /**
   * Exchanges the server REFUSED, held in `rejected` rather than destroyed.
   * Non-zero turns `idle` and `syncing` into `error` — a refused hit must never
   * be reported to a referee as a clean sync.
   */
  rejectedCount: number;
  /** The held ones a new send can cure: what Retry on the bar sends (ruling 291). */
  sendableCount: number;
  /** The held ones that are presses of the clock or of a round button (`isTap`). */
  heldPressCount: number;
  /** The held ones that hold their bout (`holdsItsBout`): the rest of their match waits. */
  heldBoutCount: number;
  /** The queued rows a send can try: not the ones that wait behind a held row of their bout. */
  freeCount: number;
  /** Last error message, if status === 'error' */
  lastError?: string;
}

export type SyncStateListener = (state: SyncState) => void;

/**
 * The saved row a sheet write is answered with (`select('*')`). A hit's names its round, whether
 * it stands, what each side gained and the number on each side: `markSynced` keeps it for the
 * swap cue by them (`keptHitOf`).
 */
interface ExchangeResponse {
  id: string;
  round_number?: number;
  voided?: boolean;
  red_score_delta?: number;
  blue_score_delta?: number;
  red_position?: number | null;
  blue_position?: number | null;
}

/**
 * Told when the server took a clock press: which press, and the clock it
 * answered with. The bout's screen shows that clock at once, with no read.
 */
export type PressSentListener = (
  press: {
    matchId: string;
    clientUuid: string;
    /** Of a round press: its button and the tablet's time of the tap. Its answer is no clock. */
    round?: { action: RoundPress; at: string };
  },
  clock: unknown,
) => void;

/** The statuses `answerRefusal` reads: about the caller or the bout, never the sequence. */
const REFUSALS = [409, 403, 401];

/** How one entry's send ended, once its answer is filed. */
type Filed = 'sent' | 'held' | 'failed' | 'offline' | 'stopped';

/** An answer of that kind, met on the way to a second try. */
interface Refused {
  refused: Response;
}

/**
 * No verdict, met on the way to a second try (ruling 344): no network,
 * read-only mode, a server fault. Nobody refused the hit a second time.
 */
interface Unanswered {
  unanswered: Response;
}

/**
 * Does this row's end move the count of failures in a row (`maxConsecutiveFailures`)? Not a row
 * that waits behind a server fault of its own bout: it says nothing about the network, and other
 * bouts go on. Behind a dead network it counts, so three rows of one bout still end the send as
 * "offline". Not a change of fighter that met a server fault (refresh 2): its door is not the
 * hits', and it must never stop them; it does not reset the count either. A dead network is
 * everybody's: a change of fighter that met none counts as every row. Not a damaged change of
 * fighter: it is held with no request made, so it says nothing of the network (closing A Minor 2).
 */
function movesFailureCount(entry: OutboxEntry, outcome: Filed, waits: Waits | null): boolean {
  if (waits === 'failed') return false;
  if (kindOf(entry) === 'lineup' && !isQueuedLineup(entry)) return false;
  return holdsItsBout(entry) || outcome !== 'failed';
}

/** Highest `sequence` in a list response, or 0 when it carries none. */
async function maxSequence(res: Response): Promise<number> {
  const rows = (await res.json().catch(() => [])) as Array<{ sequence?: number | null }>;
  if (!Array.isArray(rows)) return 0;
  return rows.reduce((max, row) => Math.max(max, row.sequence ?? 0), 0);
}

// ── SyncEngine ────────────────────────────────────────────────────────────────

export class SyncEngine {
  private apiUrl: string;
  private listeners: Set<SyncStateListener> = new Set();
  private running = false;
  /** The drain that runs, or the last one that ran. */
  private inFlight: Promise<void> = Promise.resolve();
  /** A send was asked for while one ran: the queue is walked once more. */
  private askedAgain = false;
  private sendEnded: Set<() => void> = new Set();
  private pressSent: Set<PressSentListener> = new Set();
  /** The row whose POST is out (`claimForSend`), and the filing of its answer: what the undo asks. */
  private sendingId: number | null = null;
  private filed: Promise<unknown> = Promise.resolve();
  /** A row of the pass that runs met a fault of the server, and not a dead network. */
  private metFault = false;
  /** A row of the pass that runs met a dead network. */
  private metNoNetwork = false;
  /**
   * A row of the pass that runs got a real answer: any answer but the made-up one of the service
   * worker or the drill (an edge 503 too, ruling L). Set before the answer is filed.
   */
  private metAnswer = false;
  /** The Starts the pass that runs listed whose network is not yet known (`judgeStarts`). */
  private listedStarts: number[] = [];
  /** What the engine last said: what an inbox action says again while a hit still waits. */
  private resting: SyncStatus = 'idle';
  /**
   * A press sent at once was refused for who sends it (ruling 311). It stands
   * in place of `idle` until a hit is taken or the caller changes: an action
   * that sends nothing proves nothing about the person.
   */
  private pressRefused: CallerRefusal | null = null;

  /** Max consecutive failures before engine stops and reports error. */
  private readonly maxConsecutiveFailures = 3;

  constructor(apiUrl: string) {
    this.apiUrl = apiUrl;
    hearCallerRefusals((caller) => {
      this.pressRefused = caller;
      void this.emit(caller);
    });
  }

  // ── Listeners ───────────────────────────────────────────────────────────────

  subscribe(listener: SyncStateListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * Told after each pass of a send that had something to send, whatever ended
   * it: the end of the list, an answer that stopped it, a throw. No press
   * waits for a send (ruling 316): the bout screen reads the server again
   * here. Per pass, not per send: presses that keep joining a send must not
   * keep the screen on what the server had before the first of them.
   */
  onSendEnded(ended: () => void): () => void {
    this.sendEnded.add(ended);
    return () => {
      this.sendEnded.delete(ended);
    };
  }

  /** Told at each clock press the server took, before the press leaves the queue. */
  onPressSent(sent: PressSentListener): () => void {
    this.pressSent.add(sent);
    return () => {
      this.pressSent.delete(sent);
    };
  }

  private async emit(calm: SyncStatus, lastError?: string): Promise<void> {
    const status = calm === 'idle' ? (this.pressRefused ?? calm) : calm;
    this.resting = status;
    // One read of the held hits for both counts: two reads could disagree.
    const [pendingCount, held] = await Promise.all([totalPendingCount(), getRejected()]);
    const rejected = held.length;
    // A held rejection outranks a clean phase. Emitting 'idle' with refused
    // exchanges on disk is what made the bar go green over a hit that was
    // thrown away — the operator has to be told, and told until they act.
    // Not over `signed-out` or a refused caller: "refused" would hide why nothing goes.
    const outranked = status === 'idle' || status === 'syncing';
    const effectiveStatus = rejected > 0 && outranked ? 'error' : status;
    const state: SyncState = {
      status: effectiveStatus,
      pendingCount,
      rejectedCount: rejected,
      sendableCount: held.filter(canSendAgain).length,
      heldPressCount: held.filter(isTap).length,
      heldBoutCount: held.filter(holdsItsBout).length,
      freeCount: rejected > 0 ? await freeToSend(held) : pendingCount,
      lastError,
    };
    for (const listener of this.listeners) {
      listener(state);
    }
  }

  /**
   * The state after an inbox action that sent nothing. `idle` there turned the
   * bar green over hits a signed-out or failing pad still holds: while one
   * waits, what the engine last said stands. With none left (an undo removes
   * a waiting hit and emits nothing), `idle` is true again, or the refusal of
   * a press that still stands (`pressRefused`).
   */
  private async emitResting(): Promise<void> {
    await this.emit((await totalPendingCount()) > 0 ? this.resting : 'idle');
  }

  // ── Posting ─────────────────────────────────────────────────────────────────

  /**
   * POST one outbox entry, at the given sequence.
   *
   * The sequence is a parameter rather than read off the entry so the 400 path
   * can re-send the SAME hit under a corrected one. Every optional field is
   * sent as an explicit null — see the note on `CreateExchangeDto`; do not
   * "tidy" these into omissions.
   *
   * The one exception: the stamp keys (`redStamp`, `blueStamp`, `stamp`; slice
   * 2b, call 6) are sent only when the row holds a stamp. The doors are strict:
   * an API of before 2a answers an unknown key with a 400, and a held hit holds
   * its bout. With no stamp the body is the body of before, key for key.
   */
  private postExchange(entry: OutboxEntry, sequence: number): Promise<Response> {
    // The offline drill meets the queue here, and ONLY here: every kind of row.
    // (A press that goes straight to the server meets it in `padRequest`.)
    //
    // It answers with the exact response the service worker produces during a
    // real outage, so everything downstream — the classification, the outbox,
    // the retry accounting, the bar — is the real code path rather than a
    // parallel one that might drift from it. A drill that took a shortcut past
    // any of that would be teaching the crew a screen they will never see.
    if (isDrillActive()) return Promise.resolve(offlineResponse());

    // One door per kind of row. No `default`: a new kind does not compile.
    switch (kindOf(entry)) {
      case 'lineup':
        return postLineup(this.apiUrl, entry);
      case 'orders':
        return postOrders(this.apiUrl, entry);
      case 'press':
        return postPress(this.apiUrl, entry);
      case 'round':
        return postRoundPress(this.apiUrl, entry);
      case 'level':
        return postLevelPress(this.apiUrl, entry);
      case 'penalty':
        return this.postCard(entry, sequence);
      case 'correction':
        return this.postCorrection(entry, sequence);
      case 'protest':
        return this.postProtest(entry, sequence);
      case 'exchange':
        return this.postHit(entry, sequence);
    }
  }

  /**
   * A protest, as a card is sent: the same `client_uuid` idempotency (a resend
   * answers the saved row), the tablet's time of the tap and of the send. The
   * server stamps its round; it never asks the tablet's.
   */
  private postProtest(entry: OutboxEntry, sequence: number): Promise<Response> {
    return fetchRenewingLogin(this.apiUrl, `/api/v1/matches/${entry.matchId}/protests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        clientUuid: entry.clientUuid,
        sequence,
        ...sideOnWire(entry),
        occurredAt: entry.occurredAt,
        sentAt: sentAtOf(entry),
        clockTimeMs: clockOnWire(entry),
        ...(entry.stamp ? { stamp: entry.stamp } : {}),
      }),
    });
  }

  private postCorrection(entry: OutboxEntry, sequence: number): Promise<Response> {
    return fetchRenewingLogin(this.apiUrl, `/api/v1/matches/${entry.matchId}/score-corrections`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(correctionBody(entry, sequence, sentAtOf(entry))),
    });
  }

  /**
   * A penalty is a scored artefact like an exchange: same client_uuid
   * idempotency (match_penalties.client_uuid is NOT NULL UNIQUE, migration
   * 0016), same server-side dedupe, same client-supplied occurred_at — so a
   * card drained twenty minutes later still records the moment it was issued.
   */
  private postCard(entry: OutboxEntry, sequence: number): Promise<Response> {
    return fetchRenewingLogin(this.apiUrl, `/api/v1/matches/${entry.matchId}/penalties`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        clientUuid: entry.clientUuid,
        sequence,
        ...sideOnWire(entry),
        occurredAt: entry.occurredAt,
        sentAt: sentAtOf(entry),
        clockTimeMs: clockOnWire(entry),
        ...(entry.rulesetEntryId ? { rulesetEntryId: entry.rulesetEntryId } : {}),
        ...(entry.directCard ? { directCard: entry.directCard } : {}),
        ...(entry.reason ? { reason: entry.reason } : {}),
        ...(entry.stamp ? { stamp: entry.stamp } : {}),
      }),
    });
  }

  private postHit(entry: OutboxEntry, sequence: number): Promise<Response> {
    return fetchRenewingLogin(this.apiUrl, `/api/v1/matches/${entry.matchId}/exchanges`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        clientUuid: entry.clientUuid,
        sequence,
        type: entry.type,
        occurredAt: entry.occurredAt,
        sentAt: sentAtOf(entry),
        firstStrikerColor: entry.firstStrikerColor ?? null,
        firstStrikeValue: entry.firstStrikeValue ?? null,
        afterblowValue: entry.afterblowValue ?? null,
        noExchangeReason: entry.noExchangeReason ?? null,
        clockTimeMs: clockOnWire(entry),
        ...(entry.firstStrikeTarget ? { firstStrikeTarget: entry.firstStrikeTarget } : {}),
        ...(entry.afterblowTarget ? { afterblowTarget: entry.afterblowTarget } : {}),
        ...(entry.redStamp ? { redStamp: entry.redStamp } : {}),
        ...(entry.blueStamp ? { blueStamp: entry.blueStamp } : {}),
      }),
    });
  }

  /**
   * Re-send a refused entry ONCE under a sequence derived from the server.
   *
   * Deliberately blind to WHY the server refused: matching on the message would
   * bind the client to wording it does not own. If the cause was a sequence
   * collision this succeeds; if it was anything else it is answered 400 again
   * and the caller quarantines. One attempt, never a loop.
   *
   * Returns the sequence actually used and the server's row id, or null for a
   * second 400. An answer `answerRefusal` reads (the session ended, the person
   * may not score, the Event is over) is handed back as it came: it is about
   * the caller or the bout, not about the sequence. So is an answer that is no
   * verdict at all, of the read or of the second send (ruling 344).
   */
  private async retryWithFreshSequence(
    entry: OutboxEntry,
  ): Promise<
    | { sequence: number; serverId: string; answer: Partial<ExchangeResponse> }
    | Refused
    | Unanswered
    | null
  > {
    // Never the entry's own sequence: it is in the outbox, and `nextSequence`
    // counts it.
    const sequence = await this.freshSequence(entry.matchId);
    if (typeof sequence !== 'number') return sequence;

    const res = await this.postExchange(entry, sequence);
    if (REFUSALS.includes(res.status)) return { refused: res };
    if (res.status === 400) return null;
    // Only a 2xx is on the server.
    if (!res.ok) return { unanswered: res };
    const data = (await res.json().catch(() => ({}))) as Partial<ExchangeResponse>;
    return { sequence, serverId: data.id ?? entry.clientUuid, answer: data };
  }

  /**
   * Highest sequence this match has anywhere — server or local — plus one.
   *
   * ALL FOUR server tables, not just exchanges. The counter is shared across
   * exchanges, penalties, corrections and protests (see `OutboxEntry.sequence`), so
   * re-deriving from one of them can hand a retry a number another already
   * holds — and a sequence collision is the single most likely reason the
   * entry was refused in the first place. Reading one table would fix the
   * collision it was refused for and walk straight into its twin.
   *
   * A read that is not answered hands its answer back: there is no number to
   * send under, and the hit waits (ruling 344). A read that throws has no
   * network at all, and `sendEntry` files it as it files a send that throws.
   */
  private async freshSequence(matchId: string): Promise<number | Unanswered> {
    const [exchanges, ...others] = await Promise.all(
      (['exchanges', 'penalties', 'score-corrections', 'protests'] as const).map((list) =>
        fetch(`${this.apiUrl}/api/v1/matches/${matchId}/${list}`, { credentials: 'include' }),
      ),
    );
    // Exchanges must answer — it is the older endpoint and the one every
    // match has. A read of another list that fails degrades to "none",
    // which is still better than giving up on the retry entirely.
    if (!exchanges!.ok) return { unanswered: exchanges! };
    const serverMax = Math.max(
      await maxSequence(exchanges!),
      ...(await Promise.all(others.map((list) => (list.ok ? maxSequence(list) : 0)))),
    );
    return Math.max(serverMax + 1, await nextSequence(matchId));
  }

  /**
   * A 409 and a 403 are refusals, NEVER "already on the server": the API answers
   * a repeated client_uuid with the saved row and a 2xx. A 409 here is an Event
   * that is over. A 403 the API words is "may not score this" (ruling 242: a
   * pad moved off its piste, a pad of another Event). Held with its code, and not
   * re-sent: no other sequence makes the server take it. `failed` for a 403 with
   * no code: the edge wrote it (a blocked network), about no hit, so it waits.
   * `stopped` for an answer about the CALLER: a 401, and a 403 whose code is a
   * `CallerRefusal` (rulings 244, 245).
   */
  private async answerRefusal(
    entry: OutboxEntry,
    res: Response,
  ): Promise<'held' | 'failed' | 'stopped'> {
    if (res.status === 401) {
      // A tap of the clock answered "nobody is signed in" leaves the bout for
      // the sign-in screen (ruling 342), as it did when the clock was not
      // queued. The press stays in the queue, and goes after the sign-in. It
      // may wait behind the hit that met this answer: the queue is asked.
      if (await holdsPress()) tellSessionEnded();
      return this.waitForCaller('signed-out');
    }
    const body = (await res.json().catch(() => ({}))) as FailureBody & { code?: string };
    const caller = res.status === 403 ? callerRefusalOf(body.code) : undefined;
    if (caller) return this.waitForCaller(caller);
    if (res.status === 403 && !body.code) {
      await markFailed(entry.id!, `HTTP ${res.status}`);
      return 'failed';
    }
    // Another press was saved in the same moment, and the server wrote nothing:
    // no verdict on this press, which waits for the next send.
    if (body.code === CLOCK_ROW_COLLIDED) {
      await markFailed(entry.id!, CLOCK_ROW_COLLIDED);
      return 'failed';
    }
    await quarantine(entry.id!, body.message ?? `HTTP ${res.status}`, body.code);
    return 'held';
  }

  /**
   * An answer about the caller: nobody is signed in (a 401, ruling 241), or the
   * person may not score at all. The hit is not refused and its attempt is not
   * counted as failed: it waits, in order. The drain ends here: every hit
   * behind it meets the same answer. An account's login was asked to renew
   * before a 401 (`postExchange` sends through `fetchRenewingLogin`); a PIN
   * session cannot be renewed.
   */
  private async waitForCaller(status: 'signed-out' | CallerRefusal): Promise<'stopped'> {
    noteCallerRefused();
    await this.emit(status);
    return 'stopped';
  }

  /** The server took a send: its caller is signed in and may score (`noteCallerTaken`). */
  private callerTaken(): void {
    this.pressRefused = null;
    noteCallerTaken();
  }

  /**
   * A 400 is a refusal, NOT proof that a retry can never succeed. The single
   * most likely cause is a sequence this match has already used (two pads, or
   * a reload that seeded from a stale max), so re-derive the sequence from the
   * server and try exactly once more. A second answer about the caller (a
   * 401, a 403) makes the hit wait, and a 409 is held with its own code, as a
   * first answer would. So does a second try that met no verdict (ruling 344):
   * the hit stays in the queue. Only a second 400 holds it, under the first's words and code.
   */
  private async answerBadRequest(entry: OutboxEntry, res: Response): Promise<Filed> {
    const body = (await res.json().catch(() => ({}))) as { message?: string; code?: string };
    // A press holds no sequence: another one cannot cure it. Held with its code
    // (a locked bout, a round that waits, a level bout at its time). A round
    // press the same.
    if (!isSheetEntry(entry)) {
      await quarantine(entry.id!, body.message ?? `HTTP ${res.status}`, body.code);
      return 'held';
    }
    const retried = await this.retryWithFreshSequence(entry);
    if (retried && 'refused' in retried) return this.answerRefusal(entry, retried.refused);
    if (retried && 'unanswered' in retried) return this.fileUnanswered(entry, retried.unanswered);
    if (retried) {
      await markSynced(
        entry.id!,
        entry.clientUuid,
        entry.matchId,
        retried.sequence,
        retried.serverId,
        entry.occurredAt,
        retried.answer,
      );
      this.callerTaken();
      return 'sent';
    }
    // Held, never destroyed: a refused exchange is a hit a referee actually
    // scored. Moving it out of the outbox keeps the in-order queue draining,
    // and `emit` forces 'error' while any are held, so the bar cannot go green
    // over it.
    await quarantine(entry.id!, body.message ?? `HTTP ${res.status}`, body.code);
    return 'held';
  }

  // ── Drain ───────────────────────────────────────────────────────────────────

  /**
   * Drain all pending outbox entries to the server.
   * Processes in insertion order (by id).
   *
   * The race is a hit or a card queued while a send runs: that send walks the
   * list it read at its start. So a drain asked for meanwhile means one more
   * pass, and its caller waits for that pass: the inbox reads its list again
   * once a Retry's hit is answered. A press never waits: `sendBehind`.
   */
  drain(): Promise<void> {
    if (this.running) {
      this.askedAgain = true;
      // The queue grew under a send that runs: the count is said now, so the
      // hit shows as provisional before the answer in flight. The race is the
      // send's last word (it stopped: signed out, no network): said after it,
      // `syncing` would hide why nothing goes. So this says again what the
      // engine last said, and chooses no status.
      this.emit(this.resting).catch((err: unknown) => {
        console.error('[sync] the count of a joined press could not be said', err);
      });
      return this.inFlight;
    }
    this.inFlight = this.sendQueue();
    return this.inFlight;
  }

  /**
   * What a press asks for once its hit or card is on the tablet (ruling 316):
   * a send nobody waits for. The buttons come back at once, and `onSendEnded`
   * says when the screen should read the server again. A send that throws
   * has no caller to tell, so it is logged; the hit is kept and goes with the
   * next send.
   */
  sendBehind(): void {
    this.drain().catch((err: unknown) => {
      console.error('[sync] a send nobody waited for threw', err);
    });
  }

  /**
   * What the bout's page asks when the network is back. The race is a send in
   * flight that left while the network was dead: it stops as "offline", and a
   * send asked for meanwhile stops with it (a press with no network is no
   * news). The network coming back is: wait that send out, then send again.
   * Nobody waits for it, as for `sendBehind`.
   */
  sendAfterReconnect(): void {
    this.inFlight
      .catch(() => undefined)
      .then(() => this.drain())
      .catch((err: unknown) => {
        console.error('[sync] the send after the network came back threw', err);
      });
  }

  /**
   * Send the queue for the caller as it is NOW: a sign-out just changed it.
   * The race is a send in flight (a Retry, a hit just scored). It left as the
   * old caller, so its answer says nothing of the new one: wait it out, then
   * send again.
   */
  async drainAsNewCaller(): Promise<void> {
    await this.inFlight;
    this.pressRefused = null;
    await this.drain();
  }

  /**
   * One pass of the queue, and one more for each drain asked for meanwhile. A
   * pass that stopped is not followed by another: what stopped it (the caller,
   * read-only mode, three failures in a row) meets the hit behind it too, and that hit waits.
   */
  private async sendQueue(): Promise<void> {
    this.running = true;
    try {
      do {
        this.askedAgain = false;
        const pass = await this.sendPass();
        // A walked pass that met no network and no answer: its listed Starts were pressed with
        // none. Before the pass asked meanwhile, which may meet the network again.
        if (pass === 'walked' && this.metNoNetwork && !this.metAnswer) {
          await judgeStarts('none', this.listedStarts);
        }
        if (pass !== 'empty') this.tellSendEnded();
        if (pass === 'stopped') return;
        // Not between two passes: "could not be synced" over a hit about to go.
        if (!this.askedAgain) await this.emitWalked();
      } while (this.askedAgain);
    } catch (err) {
      // Hits may have gone before the throw: the screen is told all the same.
      this.tellSendEnded();
      throw err;
    } finally {
      this.running = false;
    }
  }

  /** One listener that throws must not turn a send that went well into a failed one. */
  private tellSendEnded(): void {
    for (const ended of this.sendEnded) {
      try {
        ended();
      } catch (err) {
        console.error('[sync] a listener of the end of a send threw', err);
      }
    }
  }

  /** Walks the queue as it is now. `stopped`: an answer ended the send, and the bar says which. */
  private async sendPass(): Promise<'empty' | 'walked' | 'stopped'> {
    this.metFault = false;
    this.metNoNetwork = false;
    this.metAnswer = false;
    const pending = await getAllPending();
    this.listedStarts = unjudgedStartsOf(pending);
    if (pending.length === 0) return 'empty';

    await this.emit('syncing');

    let consecutiveFailures = 0;
    // The rows of a bout go in order, and wait behind a held one (`BoutOrder`).
    const order = new BoutOrder(await boutsBehindHeldRow());

    for (const entry of pending) {
      const waits = order.waits(entry);
      // It waits behind a row the inbox holds, or behind an earlier change of its turn: nothing
      // was tried.
      if (waits === 'behind-held' || waits === 'behind-own-turn') continue;
      const outcome = waits ?? (await this.sendClaimed(entry));
      // The undo removed it since this pass listed it: nothing was sent.
      if (outcome === 'gone') continue;
      if (outcome === 'stopped') return 'stopped';
      order.note(entry, outcome);
      if (outcome === 'failed') this.metFault = true;
      if (outcome === 'offline') this.metNoNetwork = true;
      if (!movesFailureCount(entry, outcome, waits)) continue;
      const failed = outcome === 'failed' || outcome === 'offline';
      consecutiveFailures = failed ? consecutiveFailures + 1 : 0;

      if (consecutiveFailures >= this.maxConsecutiveFailures) {
        // Nothing answered this pass: every Start in the queue was tapped while none did, those
        // tapped during it too (the pass they asked for is dropped with this one).
        if (outcome === 'offline' && !this.metAnswer) await judgeStarts('none');
        if (outcome === 'offline') await this.emit('offline');
        else await this.emit('error', 'Too many consecutive failures — check connection');
        return 'stopped';
      }
    }
    return 'walked';
  }

  /**
   * The end of a send that walked the whole queue: green, or what still waits.
   * Rows that met no network and nothing else wait as `offline`, one row as
   * ten (operator, 2026-10-12): a hall with wifi and no internet is no fault
   * of the server. `error` stays for an answer of the server, and for rows
   * that only wait behind a refused row of their bout: they are tried by no
   * send, so no network was met. A row left by a pass that walked the queue,
   * with nothing held, met one or the other.
   *
   * A refused row in the inbox does not turn "no network" into `error`
   * (operator, 2026-10-13): the bar is red over it all the same, says both,
   * and offers no Retry that could send nothing (`lib/sync-bar.ts`).
   */
  private async emitWalked(): Promise<void> {
    if ((await totalPendingCount()) === 0) return this.emit('idle');
    if (this.metFault) return this.emit('error', 'Some exchanges could not be synced');
    if (this.metNoNetwork || (await rejectedCount()) === 0) return this.emit('offline');
    return this.emit('error', 'Some exchanges could not be synced');
  }

  /**
   * Claim one row, send it, file its answer, let it go. The race is the undo
   * (`takeBack`): it may delete a row this pass has listed and not yet
   * sent, never the one that is out. `filed` is set before the claim is asked,
   * so an undo that meets the claim always has this answer to wait for.
   */
  private sendClaimed(entry: OutboxEntry): Promise<Filed | 'gone'> {
    const send = async (): Promise<Filed | 'gone'> => {
      const claimed = await claimForSend(entry.id!, (id) => {
        this.sendingId = id;
      });
      return claimed ? this.sendEntry(entry) : 'gone';
    };
    const filed = send().finally(() => {
      this.sendingId = null;
    });
    this.filed = filed;
    return filed;
  }

  /**
   * The pad's undo of one entry that waits on the tablet (rulings 317, 350).
   * A removal changes the count, so the state is said again.
   */
  async takeBack(entry: OutboxEntry): Promise<TakenBack> {
    const taken = await takeBack(entry, {
      isOnItsWay: (id) => this.sendingId === id,
      whenFiled: () => this.filed,
    });
    if (taken.kind === 'removed') await this.emitResting();
    return taken;
  }

  /**
   * Send one entry and file its answer. `offline` is a failure that reads as a
   * dead network; `failed` is any other the entry waits behind.
   */
  private async sendEntry(entry: OutboxEntry): Promise<Filed> {
    if (kindOf(entry) === 'lineup' && !isQueuedLineup(entry)) return this.holdDamagedLineup(entry);
    try {
      const res = await this.postExchange(entry, entry.sequence);
      await this.judgeByAnswer(entry, res);

      const kind = kindOf(entry);
      if (res.ok && kind === 'lineup') return await this.fileLineupSent(entry, res);
      if (res.ok && kind === 'orders') return await this.fileOrdersSent(entry, res);
      const ownDoor = kind === 'lineup' || kind === 'orders';
      if (res.status === 404 && ownDoor) return await this.answerBoutGone(entry, res);
      if (res.ok && isTap(entry)) return await this.filePressSent(entry, res);
      if (res.ok || res.status === 201) {
        // Success or idempotent duplicate — remove from outbox
        const data = (await res.json()) as ExchangeResponse;
        await markSynced(
          entry.id!,
          entry.clientUuid,
          entry.matchId,
          entry.sequence,
          data.id,
          entry.occurredAt,
          data,
        );
        this.callerTaken();
        await this.emit('syncing');
        return 'sent';
      }
      if (res.status === 400 || REFUSALS.includes(res.status)) {
        const outcome =
          res.status === 400
            ? await this.answerBadRequest(entry, res)
            : await this.answerRefusal(entry, res);
        if (outcome !== 'stopped') await this.emit('syncing');
        return outcome;
      }
      return await this.fileUnanswered(entry, res);
    } catch (err) {
      // A genuine rejection. Only reachable when the service worker is not
      // in play at all — a first load before it installs, or a dev server.
      const error = err instanceof Error ? err.message : 'Network error';
      // A throw before any answer of this pass is the send meeting no network; after one, it is
      // the tablet's store, and the Start was already judged.
      if (!this.metAnswer && entry.pressAction === 'start') await judgeStarts('none', [entry.id!]);
      await markFailed(entry.id!, error);
      return 'offline';
    }
  }

  /**
   * What one answer says of the network, for the Starts (ruling "Offline rules": only a Start
   * pressed with no network keeps the tablet's rules). The made-up answer of the service worker or
   * of the drill: this Start met none. The first real answer of a pass: every Start it listed
   * was tapped before a network answered. Written BEFORE the answer is filed: a Start held by that
   * very answer carries it into the inbox (`quarantine` copies the stored row).
   */
  private async judgeByAnswer(entry: OutboxEntry, res: Response): Promise<void> {
    if (await isMadeUpAnswer(res)) {
      if (!this.metAnswer && entry.pressAction === 'start') {
        await judgeStarts('none', [entry.id!]);
      }
      return;
    }
    if (this.metAnswer) return;
    this.metAnswer = true;
    await judgeStarts('seen', this.listedStarts);
  }

  /**
   * The server took the press, or it was already true (ruling 12): the pad
   * cannot tell the two apart, and does not need to. The bout's screen is told
   * the clock BEFORE the press leaves the queue: told after, the screen would
   * show for a moment the clock from before the press. A round press is told
   * the same way; its answer is no clock, and the listener sees that.
   */
  private async filePressSent(entry: OutboxEntry, res: Response): Promise<Filed> {
    const clock: unknown = await res.json().catch(() => null);
    const round = entry.roundAction ? { action: entry.roundAction, at: entry.occurredAt } : null;
    const press = { matchId: entry.matchId, clientUuid: entry.clientUuid, ...(round && { round }) };
    for (const sent of this.pressSent) {
      try {
        sent(press, clock);
      } catch (err) {
        console.error('[sync] a listener of a sent clock press threw', err);
      }
    }
    await dropSentPress(entry.id!);
    this.callerTaken();
    await this.emit('syncing');
    return 'sent';
  }

  /**
   * The server took a change of fighter, or had it (a resend answers the saved row): the answer
   * is kept and the row leaves the queue, in one transaction (`keepSentLineup`). Never `markSynced`:
   * `synced` holds the sheet's entries. The door checks the caller (`authorizeMatchScoring`), so a
   * 2xx clears a refusal of a press, as the other 2xx do.
   *
   * A throw here is the tablet's store, not the network: answered `failed`, which stops no other
   * row (`movesFailureCount`). The row stays queued, and its next send is answered by the server's
   * saved row. Words of our own: the server said nothing wrong.
   */
  private async fileLineupSent(entry: OutboxEntry, res: Response): Promise<Filed> {
    try {
      await keepSentLineup(entry, (await res.json()) as LineupRow);
    } catch (err) {
      console.error('[sync] a change of fighter the server took could not be kept', err);
      await markFailed(entry.id!, 'the tablet could not keep the answer');
      return 'failed';
    }
    this.callerTaken();
    await this.emit('syncing');
    return 'sent';
  }

  /**
   * The server took declared orders, or had them (a resend is answered with the bout's live pair):
   * `keepSentOrders` keeps the answer, stamped with the time it arrived (Call 23: read as its filing
   * starts, never at the send's start), and drops the row, in one transaction. A throw is the
   * tablet's store: `failed`, as `fileLineupSent`, and the next send is answered by the replay.
   */
  private async fileOrdersSent(entry: OutboxEntry, res: Response): Promise<Filed> {
    const arrivedAt = Date.now();
    try {
      await keepSentOrders(entry, (await res.json()) as OrdersAnswer | null, arrivedAt);
    } catch (err) {
      console.error('[sync] declared orders the server took could not be kept', err);
      await markFailed(entry.id!, 'the tablet could not keep the answer');
      return 'failed';
    }
    this.callerTaken();
    await this.emit('syncing');
    return 'sent';
  }

  /**
   * A change of fighter with no change in it: only a damaged store writes one (`queueLineup`
   * always writes the change). Sent, it would throw, and a throw reads as no network: three such
   * rows would end every pass. Held at once, never sent, with words and a code of our own (the
   * inbox says `pad.quarantine.lineupDamaged`); it holds nothing of its bout, and it moves no count
   * of failures in a row (`movesFailureCount`).
   */
  private async holdDamagedLineup(entry: OutboxEntry): Promise<Filed> {
    await quarantine(
      entry.id!,
      'the tablet holds this change of fighter damaged',
      'lineup_row_damaged',
    );
    await this.emit('syncing');
    return 'held';
  }

  /**
   * A 404 on a change of fighter (refresh 2) or on declared orders (slice 5): coded
   * `match_not_found`, the bout is gone, and the row is held with its code. It holds nothing of its
   * bout. Any other 404 (the edge, an API of before 2a, or of before slice 5 for orders) is no
   * verdict, as for every row.
   */
  private async answerBoutGone(entry: OutboxEntry, res: Response): Promise<Filed> {
    const body = (await res
      .clone()
      .json()
      .catch(() => null)) as FailureBody | null;
    if (body?.code !== MATCH_NOT_FOUND_CODE) return this.fileUnanswered(entry, res);
    await quarantine(entry.id!, body.message ?? `HTTP ${res.status}`, body.code);
    await this.emit('syncing');
    return 'held';
  }

  /**
   * An answer that is no verdict on the hit: it stays in the queue. Of a first
   * send, of a second try, or of the read before it (ruling 344).
   */
  private async fileUnanswered(
    entry: OutboxEntry,
    res: Response,
  ): Promise<'failed' | 'offline' | 'stopped'> {
    const body = (await res.json().catch(() => null)) as FailureBody | null;
    const kind = classifySyncFailure(res.status, body);
    // Read-only mode refuses the hits behind this one too: the queue waits,
    // in order, with no attempt counted against it (ruling 335).
    if (kind === 'maintenance') {
      await this.emit('maintenance');
      return 'stopped';
    }
    await markFailed(entry.id!, body?.message ?? kind);
    // A resolved 503 is what a real outage looks like here: the service
    // worker turns a dead network into one rather than letting fetch
    // reject, which is why the catch in `sendEntry` could never report
    // offline. See failure-kind.ts.
    return kind === 'offline' ? 'offline' : 'failed';
  }

  /**
   * Put every refused exchange a new send can cure back in the queue and drain
   * again — what the operator's Retry button does.
   *
   * The conditions behind a 400 are mostly transient in the operator's own
   * hands: unlock the match, advance the round, let the other pad finish. So
   * the recovery is one deliberate action, not an automatic loop that would
   * hammer the server for as long as the condition holds. `requeueRejected`
   * re-derives sequences, so a stale one is fixed on the way through. A hit
   * no new send can cure is not sent: it stays held (ruling 291).
   */
  async retryRejected(): Promise<number> {
    const requeued = await requeueRejected();
    if (requeued > 0) await this.drain();
    else await this.emitResting();
    return requeued;
  }

  /**
   * Retry ONE quarantined exchange, from the inbox.
   *
   * Goes through the engine rather than the store so the sync bar cannot go
   * stale: every path that changes what is held has to re-emit, and `emit`
   * re-derives `error` from the remaining count on its own.
   */
  async retryRejectedEntry(id: number): Promise<boolean> {
    const requeued = await requeueRejectedEntry(id);
    if (requeued) await this.drain();
    else await this.emitResting();
    return requeued;
  }

  /**
   * Discard ONE quarantined exchange. Destroys a scored hit — the caller is
   * responsible for having confirmed it. See `discardRejected` in outbox.ts.
   */
  async discardRejectedEntry(id: number): Promise<void> {
    // A discarded row frees the rows of its bout that waited behind it: they
    // are sent now. With none behind it, nothing is sent, and the inbox does
    // not wait for a send that runs.
    const frees = await holdsBack(id);
    await discardRejected(id);
    if (frees) await this.drain();
    else await this.emitResting();
  }

  /**
   * Discard every row of the bout of a held row: the refused ones and the ones
   * that wait behind them. Nothing is freed, so nothing is sent. The caller is
   * responsible for having confirmed it. See `discardBoutOf`.
   */
  async discardRejectedBout(id: number): Promise<number> {
    const gone = await discardBoutOf(id);
    await this.emitResting();
    return gone;
  }

  /**
   * Say the state again from what the tablet holds now. The inbox asks when it
   * opens: another tab may have dealt with a held hit, and a bar that offers
   * Review alone (ruling 291) has no other button that would find out.
   */
  async refreshState(): Promise<void> {
    await this.emitResting();
  }

  /** Is a send running right now? The undo no longer asks (`takeBack`): tests do. */
  isDraining(): boolean {
    return this.running;
  }
}

// ── Singleton factory ─────────────────────────────────────────────────────────

let _engine: SyncEngine | null = null;

export function getSyncEngine(apiUrl: string): SyncEngine {
  if (!_engine) {
    _engine = new SyncEngine(apiUrl);
    // The queue this engine sends lives in the browser's storage: ask for it to be kept.
    keepTabletStorageOnce();
  }
  return _engine;
}
