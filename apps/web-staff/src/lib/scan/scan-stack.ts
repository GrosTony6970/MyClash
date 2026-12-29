import type { ApiFailure } from '@myclash/api-client';
import type { RosterEntry } from '../useDesk';
import type { ScanFailure, ScanOutcome } from './scan-result';

/**
 * The scans of one opening of the QR lane: the rows on the screen, newest first, and who was let in.
 *
 * The rows are capped, because a morning's worth of confirmations on a cheap tablet is a scroll
 * container nobody reads and a render cost everybody pays; Undo is only ever wanted on the last few.
 * The people are not: the count at the top used to be the rows', and stopped at eight.
 */
export interface ScanStack {
  outcomes: readonly ScanOutcome[];
  admitted: ReadonlySet<string>;
}

export const EMPTY_STACK: ScanStack = { outcomes: [], admitted: new Set() };

const VISIBLE_OUTCOMES = 8;

const push = (stack: ScanStack, outcome: ScanOutcome) =>
  [outcome, ...stack.outcomes].slice(0, VISIBLE_OUTCOMES);

export const scanned = (stack: ScanStack, id: number, person: RosterEntry): ScanStack => ({
  outcomes: push(stack, { kind: 'ok', id, person, undo: 'none', undoFailure: null }),
  admitted: new Set(stack.admitted).add(person.personId),
});

export const refused = (stack: ScanStack, id: number, reason: ScanFailure): ScanStack => ({
  ...stack,
  outcomes: push(stack, { kind: 'error', id, reason }),
});

type Ok = Extract<ScanOutcome, { kind: 'ok' }>;

const patch = (stack: ScanStack, which: (row: Ok) => boolean, change: Partial<Ok>): ScanStack => ({
  ...stack,
  outcomes: stack.outcomes.map((row) =>
    row.kind === 'ok' && which(row) ? { ...row, ...change } : row,
  ),
});

export const undoing = (stack: ScanStack, id: number): ScanStack =>
  patch(stack, (row) => row.id === id, { undo: 'sending', undoFailure: null });

export const undoFailed = (stack: ScanStack, id: number, undoFailure: ApiFailure): ScanStack =>
  patch(stack, (row) => row.id === id, { undo: 'failed', undoFailure });

/**
 * The person is marked absent again. Every scan of them made up to `lastId`, the newest one when Undo
 * was pressed, is undone with it: the desk keeps one arrival per person. A later scan let them in
 * again, and stays.
 */
export function undone(stack: ScanStack, personId: string, lastId: number): ScanStack {
  const theirs = (row: ScanOutcome) => row.kind === 'ok' && row.person.personId === personId;
  const next = patch(stack, (row) => theirs(row) && row.id <= lastId, {
    undo: 'done',
    undoFailure: null,
  });
  if (stack.outcomes.some((row) => theirs(row) && row.id > lastId)) return next;
  const admitted = new Set(stack.admitted);
  admitted.delete(personId);
  return { ...next, admitted };
}
