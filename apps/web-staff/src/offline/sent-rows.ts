/**
 * The hits the server took that the swap cue's counter of Exchanges still counts (rulings 1292,
 * 1294; review FX2 I-A).
 *
 * A hit the server took leaves the queue at once (`markSynced`), and the bout's lists are read
 * only when the send has ended. In between it was in no list the screen held, and the swap counter
 * of Exchanges dipped: the swap light went out, and a "Change fighter" tapped in that gap answered
 * nothing. So `markSynced` keeps, in its own transaction, the round the SERVER put the hit in (from
 * its answer), with the page's clock (`SyncedEntry.sent`, `sentAt`). The swap counter of Exchanges
 * (`swapExchanges`) counts it in that round until a read of the list of hits that LEFT after that
 * moment has landed. That list holds it (matched by `client_uuid`: it counts once), or it was
 * voided or taken back since: either way it counts no more, and its body is dropped (`spentOf`,
 * `dropSent`).
 *
 * Survivor's cue counts it too (ruling 1295, "Exact cue, as 3a"): the hit also keeps who took its
 * points on each side, the Slot number and the points, from the server's saved row, and
 * `survivorCueTally` counts it from rows by `client_uuid`, as `swapExchanges` does.
 *
 * It counts NOWHERE else. The board, its total, the round's Exchanges, doubles and venues won, the
 * venues counter, the doubles chip, the gold, survivor's tally, every round and End decision read
 * what they read before the fix: the server's lists and row, plus the queue (`padSeries`). They
 * can read one hit low for a moment after a send, and they lag together, so no decision mixes an
 * exact count with a lagging board (ruling 1294). A board with no dip (the server naming the hits
 * its score holds) is a later slice. A card and a protest are not kept. A hit the server answers
 * as voided (a resend of a hit the undo took back) is not kept.
 *
 * The page's clock (`performance.now()`), never the time of day: it never jumps. A hit kept on
 * another page (a reload) counts nowhere: every read of this page left after it.
 *
 * Pure: no store, no React. `usePendingOutbox` reads the kept hits with the queue.
 */
import { kindOf, type KeptHit, type OutboxEntry, type SyncedEntry } from './db';

/** A hit the server took on this page, and the page's clock when its answer was filed. */
export interface SentRow {
  clientUuid: string;
  hit: KeptHit;
  at: number;
}

/** What `keptHitOf` reads of the server's answer: the saved row (`select('*')`). */
export interface KeptAnswer {
  round_number?: unknown;
  voided?: unknown;
  red_score_delta?: unknown;
  blue_score_delta?: unknown;
  red_position?: unknown;
  blue_position?: unknown;
}

/**
 * What `markSynced` keeps of the row the server took, from the server's answer; null: nothing. Not
 * a card, a protest or a press. Not a hit answered as voided. Not an answer that does not say its
 * round (a 2xx whose body did not read): its round is not known. An answer that does not say who
 * took its points keeps the round only: survivor's cue then reads that hit low, never high.
 */
export function keptHitOf(row: OutboxEntry, answer: KeptAnswer): KeptHit | null {
  if (kindOf(row) !== 'exchange' || answer.voided === true) return null;
  if (typeof answer.round_number !== 'number') return null;
  const took = tookOf(answer);
  return took ? { round: answer.round_number, took } : { round: answer.round_number };
}

/**
 * Who took the hit's points on each side (call 19): red took what blue gained
 * (`blue_score_delta`), on the number stamped on red (`red_position`), and blue the other way
 * round. The server's saved row, never the queued row's stamps: the server may clear a stamp that
 * names a foreign row (ruling 1183). Its deltas come from the one pricer (`exchangeDeltas`), as
 * the pad prices a listed row, so a hit counts the same kept and listed.
 */
function tookOf(answer: KeptAnswer): KeptHit['took'] | null {
  const { red_score_delta: redGained, blue_score_delta: blueGained } = answer;
  if (typeof redGained !== 'number' || typeof blueGained !== 'number') return null;
  if (!('red_position' in answer) || !('blue_position' in answer)) return null;
  const numberOf = (value: unknown) => (typeof value === 'number' ? value : null);
  return {
    red: { position: numberOf(answer.red_position), points: blueGained },
    blue: { position: numberOf(answer.blue_position), points: redGained },
  };
}

/** The kept hits of this page (`origin`: `performance.timeOrigin`). */
export function sentRowsOf(rows: readonly SyncedEntry[], origin: number): SentRow[] {
  const kept: SentRow[] = [];
  for (const { clientUuid, sent, sentAt } of rows) {
    if (sent && sentAt?.origin === origin) kept.push({ clientUuid, hit: sent, at: sentAt.page });
  }
  return kept;
}

/**
 * The kept hits the swap counter of Exchanges still counts. `askedAt`: the page's clock when the
 * list of hits on screen was asked for, or when the screen opened while none has landed (a hit
 * taken before the screen opened is in its first read). A hit counts while it was taken at or after
 * that moment, the referee did not take it back (`takenBack`, as a server row), and it is not
 * counted already (`counted`: the server's list on screen and the queue, by `client_uuid`).
 */
export function sentHitsOnScreen(
  sent: readonly SentRow[],
  on: { askedAt: number; takenBack: ReadonlySet<string>; counted: ReadonlySet<string> },
): SentRow[] {
  return sent.filter(({ clientUuid, at }) => {
    if (at < on.askedAt) return false;
    return !on.takenBack.has(clientUuid) && !on.counted.has(clientUuid);
  });
}

/**
 * The kept hits no read counts again: a read of the list of hits that left after them has landed
 * (`askedAt`; null while the list on screen is the tablet's copy, which drops none). `dropSent`
 * clears their bodies, so `synced` keeps no hit's body for ever. The race left, named: an older
 * read of the list that lands after a newer one (a refresh by hand overlapping one of the screen's)
 * finds the body gone, and counts the hit low for that one read; never twice.
 */
export function spentOf(sent: readonly SentRow[], askedAt: number | null): SentRow[] {
  return askedAt === null ? [] : sent.filter(({ at }) => at < askedAt);
}
