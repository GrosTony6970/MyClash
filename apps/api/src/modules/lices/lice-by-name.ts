/**
 * lice-by-name.ts — an Event's pistes by name, the one owner of how Claude's tools and drafts
 * compare piste names (slice S4, review M2; ruling 1057 choice 2). Marie says "Piste 2"; a piste
 * stored as " piste 2 " or "Pïste 2" is the same name: case, accents and the spaces around it
 * folded away. A name is matched whole, never as a part of another.
 *
 * Claude names pistes by name, so through Claude an Event never gets two pistes of one name: the
 * draft that adds pistes refuses a name the Event has or one given twice, a rename a name another
 * piste has. MyClash's own forms are unchanged, so two pistes made there may share a name. The
 * rename and the delete tell those apart by their venue (`byVenue`, review M3): "Piste 1 (Gymnase
 * Jean Moulin)", "Piste 1 (no venue)". Two of one name in one venue cannot be told apart: one must
 * be renamed in MyClash. The schedule draft names a piste bare in its words, so it never picks one
 * by its venue (ruling 1057, review m-4).
 *
 * The words name a stored piste or venue through `plainText`: a name that holds an id is never
 * shown. The person's own text is echoed only when it holds no id.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed } from '../../common/database-failed';
import { fold } from '../../common/fold';
import { containsUuidShape } from '../../common/uuid-shape';
import { plainText } from '../../common/plain-text';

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

/** The Event's pistes, in the board's order, one order every read. A failed read throws. */
export async function readEventPistes(db: SupabaseClient, eventId: string): Promise<EventPiste[]> {
  const { data, error } = await db
    .from('lices')
    .select(EVENT_PISTES_SELECT)
    .eq('event_id', eventId)
    .order('sort_order', { ascending: true })
    .order('id', { ascending: true });
  if (error) throw databaseFailed('the read of lices', error);
  return ((data ?? []) as unknown as PisteRow[]).map((row) => ({
    id: row.id,
    name: row.name,
    venue: venueName(row.venues),
  }));
}

/** A piste whose name `plainText` does not show, in a list of the Event's pistes. */
const NO_READABLE_NAME = 'a piste with no readable name';

/** A piste's name as the words show it, trimmed; undefined when it holds an id or is empty. */
const shownName = (piste: EventPiste) => plainText(piste.name.trim());

/**
 * A piste's name with its venue: "Piste 1 (Gymnase Jean Moulin)", "Piste 1 (no venue)". Undefined
 * when its name cannot be shown.
 */
function withVenue(piste: EventPiste): string | undefined {
  const name = shownName(piste);
  if (!name) return undefined;
  const venue =
    piste.venue === null ? 'no venue' : (plainText(piste.venue) ?? 'a venue with no readable name');
  return `${name} (${venue})`;
}

/**
 * A piste as Claude names it: its name, with its venue when another piste of the Event shares it.
 * Undefined when its name cannot be shown.
 */
export function pisteLabel(piste: EventPiste, pistes: readonly EventPiste[]): string | undefined {
  const key = liceNameKey(piste.name);
  const shared = pistes.some((other) => other.id !== piste.id && liceNameKey(other.name) === key);
  return shared ? withVenue(piste) : shownName(piste);
}

/** How `pisteByName` reads a name. */
export interface PisteByNameOptions {
  /** A name two pistes share is picked by its venue too: the rename's and the delete's way. */
  byVenue?: boolean;
}

/** The person's own text, quoted, or null when it holds an id: it is never echoed then. */
const echo = (asked: string): string | null => (containsUuidShape(asked) ? null : `"${asked}"`);

/** None of the Event's pistes has the name: the refusal lists them as the caller may name them. */
function noneRefusal(
  pistes: readonly EventPiste[],
  asked: string,
  eventName: string,
  byVenue: boolean,
) {
  const label = (piste: EventPiste) =>
    (byVenue ? pisteLabel(piste, pistes) : shownName(piste)) ?? NO_READABLE_NAME;
  const names = pistes.map(label).join(', ') || 'none';
  const shown = echo(asked);
  return {
    refusal: `${shown ? `No piste ${shown}` : 'No piste of that name'} at ${eventName}; its pistes are: ${names}.`,
  };
}

/**
 * Several pistes have the name: which one by venue, or the limit when their labels as shown do not
 * tell them apart (one venue, or two venues whose names cannot be shown: ruling 1057).
 */
function severalRefusal(
  found: readonly EventPiste[],
  asked: string,
  eventName: string,
  byVenue: boolean,
) {
  const shown = echo(asked);
  const several = `Several pistes at ${eventName} ${shown ? `are ${shown}` : 'have that name'}`;
  const labels = found.map((piste) => withVenue(piste) ?? NO_READABLE_NAME);
  if (!byVenue || new Set(labels.map(liceNameKey)).size < labels.length) {
    return { refusal: `${several}: MyClash cannot tell them apart.` };
  }
  return { refusal: `${several}: say which one, ${labels.join(' or ')}.` };
}

/**
 * The piste `asked` names among the Event's: by its name, else (`byVenue`) by its name with its
 * venue. None: the refusal lists the Event's pistes as the caller may name them. Several of the
 * name: the refusal asks which one by venue (`byVenue`), or names the limit.
 */
export function pisteByName(
  pistes: readonly EventPiste[],
  asked: string,
  eventName: string,
  options: PisteByNameOptions = {},
): EventPiste | { refusal: string } {
  const byVenue = options.byVenue === true;
  const key = liceNameKey(asked);
  const named = pistes.filter((piste) => liceNameKey(piste.name) === key);
  // By the label as the words show it: a piste whose name cannot be shown has none.
  const labelled = (piste: EventPiste) => {
    const label = withVenue(piste);
    return label !== undefined && liceNameKey(label) === key;
  };
  const found = named.length > 0 || !byVenue ? named : pistes.filter(labelled);
  if (found.length === 1) return found[0]!;
  if (found.length === 0) return noneRefusal(pistes, asked, eventName, byVenue);
  return severalRefusal(found, asked, eventName, byVenue);
}
