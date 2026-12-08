import { failureCode, type ApiFailure } from '@myclash/api-client';
import { isSheetEntry, kindOf, type OutboxEntry } from '../offline/db';
import { classifySyncFailure } from '../offline/failure-kind';
import { newestOf } from '../offline/newest-entry';
import { getPendingForMatch } from '../offline/outbox';
import type { TakenBack } from '../offline/take-back';
import { forgetUndone, listUndone } from '../offline/undone';
import { refusalMessage } from './refusal-copy';
import { readServerEntries, type ServerRow } from './server-entries';
import { attendUndo, settleUndone } from './settle-undone';
import { askVoid, type ServerEntry } from './void-entry';

type Translate = Parameters<typeof refusalMessage>[1];

export type ClearLastOutcome =
  /** The entry is gone: deleted on the tablet, or voided on the server. */
  | { kind: 'voided' }
  /**
   * The Event is over: for an organiser's account the server files a correction
   * request and answers 202. The hit is NOT voided, and stays on the screen
   * until somebody approves the request.
   */
  | { kind: 'sent-for-review' }
  /** `message` is null when there is nothing to say (the bout holds no entry). */
  | { kind: 'failed'; message: string | null };

/** The entry an undo took: by the server's id when the server held it, by the tablet's always. */
export interface UndoneEntry {
  id?: string;
  clientUuid: string;
}

/** What "Undo last entry" answers: an entry that is gone is named, for the screen to say which. */
export type UndoOutcome =
  Exclude<ClearLastOutcome, { kind: 'voided' }> | { kind: 'voided'; entry: UndoneEntry };

/**
 * Still the classifier the outbox drain uses, so the pad keeps ONE failure
 * vocabulary: the service worker's synthetic 503 reads as offline, not as the
 * server having an opinion. A `network` failure is the same event one layer
 * down, which is the status 0 it already took.
 */
function failed(failure: ApiFailure, t: Translate): Extract<ClearLastOutcome, { kind: 'failed' }> {
  const status = failure.kind === 'aborted' || failure.kind === 'network' ? 0 : failure.status;
  // The code tells read-only mode's 503 from a dead network: `refusalMessage` says it.
  const offline = classifySyncFailure(status, { code: failureCode(failure) }) === 'offline';
  return {
    kind: 'failed',
    message: offline
      ? t('scoring.corrections.onlineOnly')
      : refusalMessage(failure, t, 'scoring.corrections.clearLastFailed'),
  };
}

/**
 * Void one entry the server holds: the server half of the undo.
 *
 * The 202 was read as a void that landed: the screen refreshed, said nothing,
 * and the hit stayed.
 */
export async function voidOnServer(
  apiUrl: string,
  entry: ServerEntry,
  t: Translate,
): Promise<ClearLastOutcome> {
  const result = await askVoid(apiUrl, entry);
  if (result.ok) return { kind: result.data?.pendingReview ? 'sent-for-review' : 'voided' };
  return failed(result, t);
}

/** The entry an undo takes back: one the server holds, or one that waits on the tablet. */
export type ToUndo = { where: 'server'; row: ServerRow } | { where: 'tablet'; entry: OutboxEntry };

/**
 * The last line of the bout's list, as the screen draws it: the server's live
 * entries, then the tablet's waiting ones that no live server entry is. A
 * waiting entry the server holds is ONE entry, the server's (its answer was
 * lost on the way back). `rows` is null when the server could not be asked:
 * the tablet's entries are all there is to go on.
 */
export function newestToUndo(rows: ServerRow[] | null, waiting: OutboxEntry[]): ToUndo | undefined {
  const live = (rows ?? []).filter((row) => !row.voided);
  const held = new Set(live.map((row) => row.clientUuid));
  const list: ToUndo[] = [
    ...live.map((row) => ({ where: 'server' as const, row })),
    ...waiting
      .filter((entry) => !held.has(entry.clientUuid))
      .map((entry) => ({ where: 'tablet' as const, entry })),
  ];
  return newestOf(list, (line) => (line.where === 'server' ? line.row : line.entry));
}

interface UndoDeps {
  apiUrl: string;
  matchId: string;
  t: Translate;
  takeBack: (entry: OutboxEntry) => Promise<TakenBack>;
  /** A series of duels (the plan's `duels`): the undo stops at a DUEL. Absent: a round. */
  duels?: boolean;
}

/** The server holds the newest entry: it is voided there, and its copy leaves the tablet. */
async function undoOnServer(
  deps: UndoDeps,
  row: ServerRow,
  waiting: OutboxEntry[],
): Promise<ClearLastOutcome> {
  const outcome = await voidOnServer(deps.apiUrl, row, deps.t);
  const copy = waiting.find((entry) => entry.clientUuid === row.clientUuid);
  if (outcome.kind === 'voided' && copy) {
    // The void landed whatever happens here: a copy that stays is sent again, and the
    // server answers it with the voided entry it holds.
    try {
      await deps.takeBack(copy);
      await forgetUndone(copy.clientUuid);
    } catch (err) {
      console.error('[undo] the copy of a voided entry stayed on the tablet', err);
    }
  }
  return outcome;
}

/** The server took it while the undo waited: voided by its id, read again when it gave none. */
async function undoLanded(
  deps: UndoDeps,
  entry: OutboxEntry,
  serverId: string,
): Promise<ClearLastOutcome> {
  const { apiUrl, t } = deps;
  const kind = kindOf(entry);
  // `undoLastEntry` lists hits, cards and protests only: a press, a change of fighter or declared
  // orders here is a bug of this file.
  if (
    kind === 'press' ||
    kind === 'round' ||
    kind === 'level' ||
    kind === 'lineup' ||
    kind === 'orders'
  ) {
    throw new Error('Only a hit, a card or a protest is ever undone');
  }
  // No id (the store kept none, or the entry's own uuid after a second try).
  if (serverId && serverId !== entry.clientUuid) {
    return voidOnServer(apiUrl, { kind, id: serverId }, t);
  }
  const read = await readServerEntries(apiUrl, deps.matchId);
  if ('failure' in read) return failed(read.failure, t);
  const held = read.rows.find((row) => row.clientUuid === entry.clientUuid && !row.voided);
  return held ? voidOnServer(apiUrl, held, t) : { kind: 'failed', message: null };
}

/**
 * The newest entry waits on the tablet. Off the tablet it is written down
 * (`takeOffTablet`); then the server is asked for it, by the settle. A server
 * that could not be asked a moment ago is not asked again: the entry stays
 * written down, and the screen's watcher settles it later.
 */
async function undoOnTablet(
  deps: UndoDeps,
  entry: OutboxEntry,
  serverAnswered: boolean,
): Promise<ClearLastOutcome> {
  // Marked before it is written down: the watcher's run can reach it first, and
  // must send it to a finished bout as this tap would (ruling 366).
  const unmark = attendUndo(entry.clientUuid);
  try {
    const taken = await deps.takeBack(entry);
    if (taken.kind === 'landed') return await undoLanded(deps, entry, taken.serverId);
    if (!serverAnswered) return { kind: 'voided' };
    const run = await settleUndone(deps.apiUrl, deps.matchId, entry.clientUuid);
    const settled = run.get(entry.clientUuid);
    if (settled === 'review') return { kind: 'sent-for-review' };
    if (typeof settled === 'object') return failed(settled.refused, deps.t);
    // Also when the screen's watcher settled it first: it reads the bout again
    // itself, and a refusal it met is written down for the bout's screen.
    return { kind: 'voided' };
  } finally {
    unmark();
  }
}

/**
 * "Undo last entry": take back the newest hit, card or protest of a bout, wherever it
 * is (rulings 317, 318, 350).
 *
 * The server is asked first, for a short time: the newest entry is the last
 * line of the server's entries and the tablet's waiting ones together. With
 * no answer the undo works on the tablet alone, as it does offline. The
 * tablet's entries are read at the tap, before the server: a hit pressed
 * during the read is not the one undone.
 *
 * An entry an earlier undo took off the tablet is gone for the referee, even
 * while the server still holds it: the settle voids that one, the screen's
 * lists leave it out (`useTakenBack`), and this tap takes back the entry
 * before it.
 *
 * The race is the settle voiding and forgetting such an entry while this tap
 * reads. So what is written down is read BEFORE the server: an entry forgotten
 * during the read is still left out, and it is voided by then.
 */
/** A queued round press, or a queued step of a level bout: the undo stops there. */
const closesEntriesBefore = (row: OutboxEntry): boolean =>
  kindOf(row) === 'round' || kindOf(row) === 'level';

/** Why the undo stops at that row, in the words of what it is. */
const undoStops = (row: OutboxEntry | undefined, duels: boolean | undefined): string =>
  row && kindOf(row) === 'level'
    ? 'scoring.level.undoStopsAtStep'
    : duels
      ? 'scoring.rounds.undoStopsAtDuel'
      : 'scoring.rounds.undoStopsAtRound';

export async function undoLastEntry(deps: UndoDeps): Promise<UndoOutcome> {
  // A press (the clock's, a round's) is no entry of the bout's list: the undo never takes one back.
  const queued = await getPendingForMatch(deps.matchId);
  // The undo stops at a round the tablet closed. A queued "Start round" or
  // "End round" closes the entries before it with their round: taking one back
  // would make that press a lie (the round it closed is no longer over). So
  // only the entries queued AFTER the bout's newest round press can be undone,
  // and with none the undo says so, and asks the server for nothing. A queued
  // step of a level bout ("Extra time", "Sudden death") closes the entries
  // before it the same way: they made the board level, and one taken back
  // would make the step a lie.
  const lastRoundPress = queued.reduce(
    (last, row, at) => (closesEntriesBefore(row) ? at : last),
    -1,
  );
  const waiting = queued.slice(lastRoundPress + 1).filter(isSheetEntry);
  if (lastRoundPress >= 0 && waiting.length === 0) {
    return { kind: 'failed', message: deps.t(undoStops(queued[lastRoundPress], deps.duels)) };
  }
  const takenBack = new Set((await listUndone()).map((entry) => entry.clientUuid));
  const read = await readServerEntries(deps.apiUrl, deps.matchId);
  const rows = 'rows' in read ? read.rows.filter((row) => !takenBack.has(row.clientUuid)) : null;
  const newest = newestToUndo(rows, waiting);
  if (!newest) {
    return 'failure' in read ? failed(read.failure, deps.t) : { kind: 'failed', message: null };
  }
  const outcome =
    newest.where === 'server'
      ? await undoOnServer(deps, newest.row, waiting)
      : await undoOnTablet(deps, newest.entry, 'rows' in read);
  if (outcome.kind !== 'voided') return outcome;
  const entry: UndoneEntry =
    newest.where === 'server'
      ? { id: newest.row.id, clientUuid: newest.row.clientUuid }
      : { clientUuid: newest.entry.clientUuid };
  return { kind: 'voided', entry };
}
