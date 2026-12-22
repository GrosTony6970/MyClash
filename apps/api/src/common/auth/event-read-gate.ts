/**
 * The public-read gate for an Event's contents: a DRAFT Event is org-only, and
 * answers anyone outside its organisation as an unknown one. Split out of
 * `event-authz.ts`, which keeps the write-side role checks.
 */
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { isPublicEvent } from '@myclash/types';
import type { EventAuthzDeps } from './event-authz';
import { ANONYMOUS_USER_ID } from './request-user';
import { databaseFailed } from '../database-failed';

// The rule moved to @myclash/types so the organiser app reads it too (old-code review E1).
export { isPublicEvent };

export interface EventVisibilityRow {
  status: string;
  organization_id: string;
  event_kind: string | null;
}

/**
 * A non-public event is 404, never 403 — a 403 confirms it exists, and the
 * existence of an unannounced event is part of what is being hidden.
 *
 * `ref` is whatever the caller was addressed BY, not always the id: on
 * `getEventBySlug` it is the slug, so a hidden event and a slug that matches
 * nothing produce the same sentence. Echoing the id there would have handed
 * back the very thing the gate exists to withhold.
 */
function hidden(ref: string): never {
  throw eventNotFound(ref);
}

/** The 404 of `hidden()`: an unknown Event and a hidden one alike, in the same words. */
export function eventNotFound(ref: string): NotFoundException {
  return new NotFoundException(`Event "${ref}" not found`);
}

/**
 * The 404 of the public Tournament gates (`hiddenFromReader`'s callers): an unknown Tournament and
 * a hidden one alike, in the same words, by id or by slug.
 */
export function tournamentNotFound(ref: string): NotFoundException {
  return new NotFoundException(`Tournament ${ref} not found`);
}

/**
 * Gate a row the caller had to read anyway, so the check costs no extra
 * round-trip there.
 *
 * `resolveUserId` is a THUNK on purpose. `resolveRequestUserId` does a GoTrue
 * round-trip whenever a token is present, and these are high-traffic public
 * reads. A public
 * event returns at step 2 and never resolves an identity at all.
 *
 * A missing row returns rather than throwing: `/schedule` answers `[]` for an
 * unknown id today and its callers depend on that shape. Inventing a 404 here
 * would be a second, unrelated behaviour change.
 */
export async function assertCanReadEventRow(
  deps: EventAuthzDeps,
  ref: string,
  row: EventVisibilityRow | null,
  resolveUserId: () => Promise<string>,
): Promise<void> {
  if (!row) return;
  if (isPublicEvent(row)) return;

  const userId = await resolveUserId();
  if (userId === ANONYMOUS_USER_ID) hidden(ref);

  try {
    // `read_only` is the floor of the role hierarchy, i.e. ANY member — the
    // same bar `is_org_member` sets in the RLS policy this mirrors.
    await deps.orgs.assertOrgRole(row.organization_id, userId, 'read_only');
  } catch (error) {
    // Only a refusal hides the Event; a failed read stays a 5xx.
    if (error instanceof ForbiddenException) hidden(ref);
    throw error;
  }
}

/** Fetch the visibility row, then gate on it. */
export async function assertCanReadEvent(
  deps: EventAuthzDeps,
  eventId: string,
  resolveUserId: () => Promise<string>,
): Promise<void> {
  const { data, error } = await deps.supabase.service
    .from('events')
    .select('status, organization_id, event_kind')
    .eq('id', eventId)
    .maybeSingle();
  if (error) throw databaseFailed('the read of events', error);
  await assertCanReadEventRow(deps, eventId, data as EventVisibilityRow | null, resolveUserId);
}
