/**
 * lice-by-name.ts — an Event's pistes by name, the one owner of how Claude's tools and drafts
 * compare piste names (slice S4, review M2; ruling 1057 choice 2). Marie says "Piste 2"; a piste
 * stored as " piste 2 " or "Pïste 2" is the same name: case, accents and the spaces around it
 * folded away. A name is matched whole, never as a part of another.
 *
 * Claude names pistes by name, so through Claude an Event never gets two pistes of one name: the
 * draft that adds pistes refuses a name the Event has or one given twice, a rename a name another
 * piste has. MyClash's own forms are unchanged, so two pistes made there may share a name. Those
 * are told apart by their venue (review M3): "Piste 1 (Gymnase Jean Moulin)", "Piste 1 (no
 * venue)". Two of one name in one venue cannot be told apart: one must be renamed in MyClash.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed } from '../../common/database-failed';
import { fold } from '../../common/fold';

/** The key two piste names are compared by: equal keys are one name. */
export const liceNameKey = (name: string): string => fold(name.trim());

/** One of the Event's pistes, as the name checks read it: its name, and its venue's or none. */
export interface EventPiste {
  id: string;
  name: string;
  venue: string | null;
}

export const EVENT_PISTES_SELECT = 'id, name, venues(name)';

type PisteRow = { id: string; name: string; venues?: unknown };

/** A many-to-one embed has come back as an object and as a one-row array. */
function venueName(embed: unknown): string | null {
  const venue = (Array.isArray(embed) ? embed[0] : embed) as { name?: unknown } | null | undefined;
  return typeof venue?.name === 'string' ? venue.name : null;
}

/** The Event's pistes, in the board's order. A failed read throws. */
export async function readEventPistes(db: SupabaseClient, eventId: string): Promise<EventPiste[]> {
  const { data, error } = await db
    .from('lices')
    .select(EVENT_PISTES_SELECT)
    .eq('event_id', eventId)
    .order('sort_order', { ascending: true });
  if (error) throw databaseFailed('the read of lices', error);
  return ((data ?? []) as unknown as PisteRow[]).map((row) => ({
    id: row.id,
    name: row.name,
    venue: venueName(row.venues),
  }));
}

/** A piste's name with its venue: "Piste 1 (Gymnase Jean Moulin)", "Piste 1 (no venue)". */
const withVenue = (piste: EventPiste) => `${piste.name.trim()} (${piste.venue ?? 'no venue'})`;

/** A piste as Claude names it: its name, with its venue when another piste of the Event shares it. */
export function pisteLabel(piste: EventPiste, pistes: readonly EventPiste[]): string {
  const key = liceNameKey(piste.name);
  const shared = pistes.some((other) => other.id !== piste.id && liceNameKey(other.name) === key);
  return shared ? withVenue(piste) : piste.name;
}

/**
 * The piste `asked` names among the Event's: by its name, else by its name with its venue. None:
 * the refusal lists the Event's pistes as Claude may name them. Several of the name: the refusal
 * asks which one by venue, or names the limit when two of them share a venue.
 */
export function pisteByName(
  pistes: readonly EventPiste[],
  asked: string,
  eventName: string,
): EventPiste | { refusal: string } {
  const key = liceNameKey(asked);
  const named = pistes.filter((piste) => liceNameKey(piste.name) === key);
  const found =
    named.length > 0 ? named : pistes.filter((piste) => liceNameKey(withVenue(piste)) === key);
  if (found.length === 1) return found[0]!;
  if (found.length === 0) {
    const names = pistes.map((piste) => pisteLabel(piste, pistes)).join(', ') || 'none';
    return { refusal: `No piste "${asked}" at ${eventName}; its pistes are: ${names}.` };
  }
  if (new Set(found.map((piste) => piste.venue)).size < found.length) {
    return {
      refusal: `Several pistes at ${eventName} are "${asked}": MyClash cannot tell them apart.`,
    };
  }
  const which = found.map(withVenue).join(' or ');
  return { refusal: `Several pistes at ${eventName} are "${asked}": say which one, ${which}.` };
}
