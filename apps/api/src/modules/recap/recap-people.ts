/**
 * Who may have a recap: the rows of one account at some Events, or every account of one Event. A person is on an
 * Event's roster (`persons`), or is known there by a profile alone (`global_persons`): a referee, an instructor.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { readEveryRowOfListOrFault } from '../../common/read-every-row-in-chunks';
import type { RecapPerson } from './recap-parts';
import { idsOf } from './recap-reads';

type ProfileRow = { id: string; claimed_by_user_id: string };

/** One row for each of these Events: what the account has there is for the parts to say. */
export async function readPeopleOfUser(
  db: SupabaseClient,
  userId: string,
  eventIds: readonly string[],
): Promise<RecapPerson[]> {
  // Nobody is asked about: then not the profile either.
  if (eventIds.length === 0) return [];
  const [roster, profiles] = await Promise.all([
    readEveryRowOfListOrFault<{ id: string; event_id: string }>(
      'the read of persons',
      eventIds,
      (piece) =>
        db
          .from('persons')
          .select('id, event_id')
          .in('event_id', piece)
          .eq('claimed_by_user_id', userId),
    ),
    readEveryRowOfListOrFault<{ id: string }>('the read of global_persons', [userId], (piece) =>
      db.from('global_persons').select('id').in('claimed_by_user_id', piece),
    ),
  ]);
  const personAt = new Map(roster.map((row) => [row.event_id, row.id]));
  // An account claims one profile at most (a unique index, 0063).
  const globalPersonId = profiles[0]?.id ?? null;
  return idsOf(eventIds).map((eventId) => ({
    eventId,
    userId,
    personId: personAt.get(eventId) ?? null,
    globalPersonId,
  }));
}

/**
 * Every account that may have a part in this Event, each once. The profile is named when it has a duty or a
 * Workshop there: nothing else of a part is read by profile.
 */
export async function readPeopleOfEvent(
  db: SupabaseClient,
  eventId: string,
): Promise<RecapPerson[]> {
  const [roster, duties, workshops] = await Promise.all([
    readEveryRowOfListOrFault<ProfileRow>('the read of persons', [eventId], (piece) =>
      db
        .from('persons')
        .select('id, claimed_by_user_id')
        .in('event_id', piece)
        .not('claimed_by_user_id', 'is', null),
    ),
    readEveryRowOfListOrFault<{ id: string; person_id: string }>(
      'the read of referee_assignments',
      [eventId],
      (piece) => db.from('referee_assignments').select('id, person_id').in('event_id', piece),
    ),
    readEveryRowOfListOrFault<{
      id: string;
      workshop_instructors: { global_person_id: string | null }[];
    }>('the read of workshops', [eventId], (piece) =>
      db
        .from('workshops')
        .select('id, workshop_instructors(id, global_person_id)')
        .in('event_id', piece),
    ),
  ]);
  const instructors = workshops.flatMap((workshop) => workshop.workshop_instructors);
  const profiles = await readEveryRowOfListOrFault<ProfileRow>(
    'the read of global_persons',
    idsOf([
      ...duties.map((duty) => duty.person_id),
      ...instructors.map((instructor) => instructor.global_person_id),
    ]),
    (piece) =>
      db
        .from('global_persons')
        .select('id, claimed_by_user_id')
        .in('id', piece)
        .not('claimed_by_user_id', 'is', null),
  );
  const people = new Map<string, RecapPerson>();
  for (const { id, claimed_by_user_id: userId } of roster)
    people.set(userId, { eventId, userId, personId: id, globalPersonId: null });
  for (const { id, claimed_by_user_id: userId } of profiles) {
    const personId = people.get(userId)?.personId ?? null;
    people.set(userId, { eventId, userId, personId, globalPersonId: id });
  }
  return [...people.values()];
}
