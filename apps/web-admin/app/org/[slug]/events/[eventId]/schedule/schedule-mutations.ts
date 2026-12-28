/**
 * The one way the schedule surface writes to the API.
 *
 * WHY THIS EXISTS: every write on this board used to be fire-and-forget.
 * `saveMatchPosition` awaited its PATCH, read neither `res.ok` nor threw, and
 * was called as a floating `void` from the drag, group-drop, run-clear,
 * undo/redo, lice-shift and sidebar-unschedule paths. A rejected write left the
 * optimistic UI showing a placement that did not exist, with no banner, no
 * rollback and no console trace — and it did NOT heal on the next tick: no
 * realtime event fires for a write that never happened, and the poll fallback
 * was then stopped while the socket was SUBSCRIBED. Correction waited for an unrelated
 * change or a page reload. `clearActiveDay` was the worst shape: on a 401 the
 * operator saw the whole day emptied on screen while every match stayed
 * scheduled in the database, on the pad and on the public display.
 *
 * So: a non-OK response is an exception here, never a return value. Callers
 * cannot ignore it by forgetting to check a boolean.
 *
 * ROLLBACK IS A REFETCH, not a snapshot. Restoring a remembered previous state
 * at every call site drifts the moment one of them forgets a field; re-reading
 * the server cannot. The caller's recovery path is therefore always "refetch
 * from source of truth".
 *
 * ── The transport is `apiRequest`, not `fetch` ──────────────────────────────
 * This module used to own its own request: `credentials: 'include'`, a
 * hand-rolled Content-Type, a `JSON.stringify`, a `try/catch` around the fetch
 * and a `messageFrom` that read `body.message` and nothing else. That is the
 * seam in `@myclash/api-client`, written a second time — and the copy was
 * already behind: it never read the RFC 9457 `detail` member, it never read
 * `details.validationErrors`, so a placement refused on four fields reported
 * one, and it turned an unparseable body into the invented status line
 * "502 Bad Gateway" — prose no operator asked for and no translator saw.
 *
 * What stays is the CONTRACT, which is this module's actual reason to exist: a
 * refusal throws. `apiRequest` never throws by design, so the throw is built
 * here, once, on top of it.
 *
 * Still pure: no React, no i18n. It carries the structured failure rather than
 * a sentence, because only the component has `t()` — see `useScheduleWrites`.
 */

import { BAR_CHANGED_CODE, PROGRAMME_CHANGED_CODE } from '@myclash/types';
import { apiRequest, failureDetail, failureMessage, type ApiFailure } from '@myclash/api-client';
import { dayHoursRefusal } from './day-hours-refusal';
import { midnightRefusal } from './midnight-refusal';
import { partlyPlacedRefusal } from './partly-placed-refusal';

export interface MutateInit {
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** Serialized as JSON with the matching Content-Type. Omit for a bodyless verb. */
  body?: unknown;
  signal?: AbortSignal;
}

/** Status used when the request never reached the server at all. */
export const NETWORK_FAILURE_STATUS = 0;

/** The HTTP status behind a failure, or zero when there was no response. */
function statusOf(failure: ApiFailure): number {
  return failure.kind === 'http' || failure.kind === 'unauthenticated'
    ? failure.status
    : NETWORK_FAILURE_STATUS;
}

export class ScheduleMutationError extends Error {
  /** HTTP status, or `NETWORK_FAILURE_STATUS` when there was no response. */
  readonly status: number;
  readonly url: string;
  /**
   * The refusal, structured. This is what a caller renders — `failureMessage`
   * turns it into the operator's language, picks every rejected field over the
   * first one, and knows a scrubbed 5xx has nothing worth showing. `message`
   * below is for a console and a Sentry title; it is not user-facing.
   */
  readonly failure: ApiFailure;

  constructor(message: string, url: string, failure: ApiFailure) {
    super(message);
    this.name = 'ScheduleMutationError';
    this.status = statusOf(failure);
    this.url = url;
    this.failure = failure;
  }
}

/**
 * A line for the console. The server's own reason when it sent one, otherwise
 * the shape of the failure — never a sentence dressed up as one an operator
 * should read, which is what the old `${status} ${statusText}` fallback was.
 */
function diagnosis(failure: ApiFailure): string {
  return failureDetail(failure) ?? `${failure.kind} ${statusOf(failure)}`;
}

/**
 * Issue one schedule write. Resolves with the parsed body (or null for an empty
 * one), throws `ScheduleMutationError` for any non-OK response and for a
 * network failure.
 *
 * Takes a FULL url rather than a path, so the base URL stays the caller's — the
 * board resolves it once and hands the same string to every write.
 */
export async function mutateSchedule<T = unknown>(
  url: string,
  init: MutateInit,
): Promise<T | null> {
  const r = await apiRequest<T>('', url, {
    method: init.method,
    ...(init.body === undefined ? {} : { body: init.body }),
    ...(init.signal ? { signal: init.signal } : {}),
  });
  if (!r.ok) throw new ScheduleMutationError(diagnosis(r), url, r);
  // A 204 and an empty body both parse to undefined; the callers that read a
  // result test for null.
  return r.data ?? null;
}

/** The save of a programme that somebody else changed meanwhile (ruling 1859). */
export function isProgrammeChanged(err: unknown): boolean {
  if (!(err instanceof ScheduleMutationError) || err.failure.kind !== 'http') return false;
  return err.failure.code === PROGRAMME_CHANGED_CODE;
}

/**
 * A refused write in words, with the caller's own sentence as the fallback.
 *
 * The board's writes, the planner's and its sheet saves all read this, so a
 * refusal is worded one way. The schedule words these refusals itself: a shift
 * past midnight (ruled 2026-11-21), new hours of the day that would leave something
 * outside, a batch that landed in part, and a programme or one bar that somebody else changed; the board adds a busy piste, whose names it knows. Every other one is the
 * API's. `t` is passed in, which keeps this module free of i18n.
 */
export function refusalText(
  err: unknown,
  t: (key: string, values?: Record<string, string | number>) => string,
  fallback?: string,
): string | null {
  if (isProgrammeChanged(err)) return t('organizer.schedulePage.planner.programmeChanged');
  if (err instanceof ScheduleMutationError) {
    if (err.failure.kind === 'http' && err.failure.code === BAR_CHANGED_CODE) {
      return t('organizer.schedulePage.grid.barChanged');
    }
    return (
      midnightRefusal(err.failure, t) ??
      dayHoursRefusal(err.failure, t) ??
      partlyPlacedRefusal(err.failure, t) ??
      failureMessage(err.failure, t, fallback)
    );
  }
  return err instanceof Error ? err.message : (fallback ?? String(err));
}
