/**
 * The Event-role check for a route addressed by person id.
 *
 * A person is on exactly one Event's roster (`persons.event_id` is required), so
 * the Event is read from the PERSON, never taken from the caller. Beside
 * `event-authz.ts` rather than in it only because that file is at its line budget.
 */
import { NotFoundException } from '@nestjs/common';
import {
  assertCanManageEvent,
  assertEventMember,
  MANAGE_EVENT_ROLE,
  type EventAuthzDeps,
  type OrgRole,
} from './event-authz';
import { databaseFailed } from '../database-failed';

/** The Event the person is on — `persons.event_id` — or null for no such person. */
export async function eventIdForPerson(
  supabase: EventAuthzDeps['supabase'],
  personId: string,
): Promise<string | null> {
  const { data, error } = await supabase.service
    .from('persons')
    .select('event_id')
    .eq('id', personId)
    .maybeSingle();
  if (error) throw databaseFailed('the read of persons', error);
  return data ? String((data as { event_id: string }).event_id) : null;
}

/**
 * Assert the caller holds `minRole` on the Event the person is on, and return
 * THAT EVENT's id — not the organisation's, unlike the `assertCanManage*` family:
 * the force-delete has to hold the Event it was sent to the person's own.
 * Reads pass `'read_only'`, the bar `assertEventMember` sets.
 */
export async function assertCanManagePerson(
  deps: EventAuthzDeps,
  personId: string,
  userId: string,
  minRole: OrgRole = MANAGE_EVENT_ROLE,
): Promise<string> {
  const eventId = await requireEventIdForPerson(deps.supabase, personId);
  await assertCanManageEvent(deps, eventId, userId, minRole);
  return eventId;
}

/** `assertEventMember` reached through a person: returns the caller's role. */
export async function assertPersonEventMember(
  deps: EventAuthzDeps,
  personId: string,
  userId: string,
): Promise<OrgRole> {
  return assertEventMember(deps, await requireEventIdForPerson(deps.supabase, personId), userId);
}

async function requireEventIdForPerson(
  supabase: EventAuthzDeps['supabase'],
  personId: string,
): Promise<string> {
  const eventId = await eventIdForPerson(supabase, personId);
  if (!eventId) throw new NotFoundException(`Person ${personId} not found`);
  return eventId;
}
