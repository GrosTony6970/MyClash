import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed, reportDatabaseFault } from '../../common/database-failed';
import { HARD_CODED_DEFAULT_SLOTS, PHASE_TYPES } from '../referees/staffing.service';

/**
 * The referee places a new Tournament takes from the one it starts from (`start-from.ts`, ruling 1886),
 * with the roles that may fill each.
 *
 * Inside one Event, a Tournament with no places of its own follows the Event's, and so does its copy:
 * nothing is written. From another Event the copy would follow another default, so the places the source
 * really has are written: its own, else its Event's, else the floor. A custom role belongs to its Event:
 * the new one gets this Event's role of that name, made here when it has none. The old one could not be
 * given to anybody here, and its Event could no longer be deleted.
 */

interface Role {
  id: string;
  name: string;
  color: string;
  description: string | null;
  is_system: boolean;
  /** The place of the role in its Event's list: the first role of a place names it (`skillsOfSlots`). */
  sort_order: number;
}

interface Place {
  phase_type: string;
  slot_index: number;
  display_name: string | null;
  roles: Role[];
}

const systemRole = (id: string): Role => ({
  ...{ id, name: id, color: 'slate', description: null, is_system: true, sort_order: 0 },
});

/** What a source with no places stored anywhere runs on. */
const floor = (): Place[] =>
  PHASE_TYPES.flatMap((phase_type) =>
    HARD_CODED_DEFAULT_SLOTS.map((slot) => ({
      ...{ phase_type, slot_index: slot.index, display_name: slot.displayName },
      roles: slot.allowedSkillIds.map(systemRole),
    })),
  );

const placesOf = (rows: unknown, link: string): Place[] =>
  ((rows ?? []) as Array<Omit<Place, 'roles'> & Record<string, unknown>>).map((row) => ({
    ...{ phase_type: row.phase_type, slot_index: row.slot_index, display_name: row.display_name },
    roles: (row[link] as Array<{ referee_skills: Role }>).map((held) => held.referee_skills),
  }));

/** The places the source runs on, as they must be written for the copy. */
export async function readPlaces(
  db: SupabaseClient,
  source: { id: string; eventId: string },
  eventId: string,
): Promise<Place[]> {
  const own = await db
    .from('tournament_slot_config')
    .select(
      'phase_type, slot_index, display_name, tournament_slot_allowed_skills(referee_skills(id, name, color, description, is_system, sort_order))',
    )
    .eq('tournament_id', source.id);
  if (own.error) throw databaseFailed('the read of tournament_slot_config', own.error);
  const places = placesOf(own.data, 'tournament_slot_allowed_skills');
  if (places.length > 0 || source.eventId === eventId) return places;

  const shared = await db
    .from('event_slot_config_default')
    .select(
      'phase_type, slot_index, display_name, event_slot_config_default_skills(referee_skills(id, name, color, description, is_system, sort_order))',
    )
    .eq('event_id', source.eventId);
  if (shared.error) throw databaseFailed('the read of event_slot_config_default', shared.error);
  const inherited = placesOf(shared.data, 'event_slot_config_default_skills');
  return inherited.length > 0 ? inherited : floor();
}

const sameName = (a: string, b: string) =>
  a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();

/**
 * The role of `eventId` that stands for each custom role of the source's Event, by its old id, and the
 * ids of those made here. One this Event had hidden is shown again: nobody could be given it.
 */
async function rolesHere(
  db: SupabaseClient,
  eventId: string,
  places: Place[],
): Promise<{ here: Map<string, string>; madeIds: string[] }> {
  const custom = new Map(
    places.flatMap((place) => place.roles.filter((r) => !r.is_system).map((r) => [r.id, r])),
  );
  const here = new Map<string, string>();
  if (custom.size === 0) return { here, madeIds: [] };
  const { data, error } = await db
    .from('referee_skills')
    .select('id, name')
    .eq('event_id', eventId);
  if (error) throw databaseFailed('the read of referee_skills', error);
  const made: Array<{ id: string; [column: string]: unknown }> = [];
  const found: string[] = [];
  for (const { id, name, color, description, sort_order } of custom.values()) {
    const known = data.find((role) => role.id === id || sameName(role.name, name));
    // As `createCustomSkill` names one.
    const hex = (uuid: string, length: number) => uuid.replace(/-/g, '').slice(0, length);
    const roleId: string = known?.id ?? `custom-${hex(eventId, 8)}-${hex(randomUUID(), 6)}`;
    here.set(id, roleId);
    if (known) {
      if (known.id !== id) found.push(known.id);
      continue;
    }
    made.push({
      ...{ id: roleId, event_id: eventId, name, color, is_system: false, sort_order },
      description: description ?? '',
    });
  }
  if (found.length > 0) {
    const shown = await db
      .from('event_hidden_skills')
      .delete()
      .eq('event_id', eventId)
      .in('skill_id', found);
    if (shown.error) throw databaseFailed('the write of event_hidden_skills', shown.error);
  }
  if (made.length === 0) return { here, madeIds: [] };
  const written = await db.from('referee_skills').insert(made);
  if (written.error) throw databaseFailed('the write of referee_skills', written.error);
  return { here, madeIds: made.map(({ id }) => id) };
}

/** Writes the places, or fails and takes back the roles it made; the caller takes the Tournament back. */
export async function writePlaces(
  db: SupabaseClient,
  to: { tournamentId: string; eventId: string },
  places: Place[],
): Promise<void> {
  if (places.length === 0) return;
  const { here, madeIds } = await rolesHere(db, to.eventId, places);
  try {
    await writeRows(db, to.tournamentId, places, here);
  } catch (failure) {
    if (madeIds.length > 0) {
      // Refused by the database for a role another copy took meanwhile: it stays, and is in use.
      const { error } = await db.from('referee_skills').delete().in('id', madeIds);
      if (error) reportDatabaseFault('the write of referee_skills', error, 'events/tournaments');
    }
    throw failure;
  }
}

async function writeRows(
  db: SupabaseClient,
  tournamentId: string,
  places: Place[],
  here: ReadonlyMap<string, string>,
): Promise<void> {
  const rows = places.map(({ phase_type, slot_index, display_name }) => ({
    ...{ tournament_id: tournamentId, phase_type, slot_index, display_name },
  }));
  const { data, error } = await db
    .from('tournament_slot_config')
    .insert(rows)
    .select('id, phase_type, slot_index');
  if (error) throw databaseFailed('the write of tournament_slot_config', error);
  const idOf = new Map(data.map((row) => [`${row.phase_type}:${row.slot_index}`, row.id]));
  // Two roles of the source with one name are one role here: a place holds it once.
  const roles = places.flatMap((place) =>
    [...new Set(place.roles.map((role) => here.get(role.id) ?? role.id))].map((skill_id) => ({
      slot_config_id: idOf.get(`${place.phase_type}:${place.slot_index}`),
      skill_id,
    })),
  );
  if (roles.length === 0) return;
  const written = await db.from('tournament_slot_allowed_skills').insert(roles);
  if (written.error)
    throw databaseFailed('the write of tournament_slot_allowed_skills', written.error);
}
