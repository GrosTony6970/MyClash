/**
 * venue-link-action.ts — `link_venue`, Claude's draft that links one of the club's venues to an
 * Event (slice S4; rulings 1049, 1050, 1057 choice 1; review M3, m3, m4). Marie tells Claude "use
 * our venue Gymnase Jean Moulin". The draft stores the venue's name and the pistes its link copies
 * into the Event (`venueCopies`, the rule the venues' owner copies by). Apply links it through
 * `VenuesService.ensureEventVenueLinked`, which adds and never removes: the whole-set reconcile
 * (`setEventVenues`) would delete the pistes of a venue another save linked meanwhile. Its entry
 * is plugged into `LICE_KINDS`.
 */
import type { ReadableDraftAction } from '@myclash/types';
import { NotFoundException } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed } from '../../common/database-failed';
import { liceNameKey, readEventPistes } from '../lices/lice-by-name';
import { venueCopies } from '../venues/venue-copies';
import { EVENT_CHANGED_IN_APPLY, eventChanged } from './event-actions';
import type { LiceKind, LiceMisfit } from './lice-actions';
import { plainText } from './plain-text';

type Action = Record<string, unknown>;

/** One of the club's venues, as the link reads it. */
export interface ClubVenue {
  id: string;
  name: string;
  hosts_tournament: boolean;
}

export const CLUB_VENUE_SELECT = 'id, name, hosts_tournament';

/** What linking a venue does to the Event: the pistes it copies, and those whose name clashes. */
export interface VenueLink {
  copies: string[];
  /** Copies named as a piste of the Event, or as another copy (case, accents, spaces ignored). */
  clashes: string[];
}

/** The one read of a link's reach, which the tool and Apply share. */
export async function venueLink(
  db: SupabaseClient,
  eventId: string,
  venue: ClubVenue,
): Promise<VenueLink> {
  const hostsTournament = venue.hosts_tournament;
  const copies = (await venueCopies(db, eventId, { id: venue.id, hostsTournament })).map(
    (piste) => piste.name,
  );
  if (copies.length === 0) return { copies, clashes: [] };
  const keys = (await readEventPistes(db, eventId)).map((piste) => liceNameKey(piste.name));
  const clashes = copies.filter((name, index) => {
    const key = liceNameKey(name);
    return keys.includes(key) || copies.findIndex((other) => liceNameKey(other) === key) !== index;
  });
  return { copies, clashes };
}

/** The `link_venue` action of `venue`, with its name and the pistes its link copies now. */
export function linkVenueAction(venue: ClubVenue, link: VenueLink): Action {
  return { kind: 'link_venue', venueId: venue.id, venue: venue.name, copies: link.copies };
}

const isNames = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((name) => typeof name === 'string');

/** The venue it names (its id is checked by `checkIds`), the name it had, and the copy list. */
function linkVenueFaults(action: Action): string[] {
  const faults: string[] = [];
  if (typeof action['venueId'] !== 'string') faults.push('A venue link names its venue');
  if (typeof action['venue'] !== 'string' || action['venue'] === '') {
    faults.push('A venue link must hold the name the venue had when it was made');
  }
  if (!isNames(action['copies'])) faults.push('A venue link must hold the pistes it copies');
  return faults;
}

/** The venue by its id, when it is one of the Event's club's; null when not. */
async function clubVenue(db: SupabaseClient, eventId: string, venueId: string) {
  const event = await db.from('events').select('organization_id').eq('id', eventId).maybeSingle();
  if (event.error) throw databaseFailed('the read of events', event.error);
  const orgId = (event.data as { organization_id?: string } | null)?.organization_id;
  if (!orgId) return null;
  const venue = await db
    .from('venues')
    .select(CLUB_VENUE_SELECT)
    .eq('id', venueId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (venue.error) throw databaseFailed('the read of venues', venue.error);
  return venue.data as ClubVenue | null;
}

/**
 * Why a checked link does not fit the Event as it is now, all "not as shown": the venue is gone,
 * another club's or renamed; the pistes it copies changed; a copy's name clashes with a piste of
 * the Event (review M3: Claude never makes two pistes of one name).
 */
async function linkMisfit(
  db: SupabaseClient,
  eventId: string,
  action: Action,
): Promise<LiceMisfit | null> {
  const venue = await clubVenue(db, eventId, String(action['venueId']));
  if (!venue || venue.name !== action['venue']) return { changed: true };
  const link = await venueLink(db, eventId, venue);
  const stored = action['copies'] as string[];
  const same = link.copies.length === stored.length && link.copies.every((n, i) => n === stored[i]);
  return same && link.clashes.length === 0 ? null : { changed: true };
}

/**
 * Apply's write, through the venues' owner, which links once and copies once. The owner asks no
 * role: Apply has asked the club's admin bar (`assertDraftAccess`), the bar of `setEventVenues`
 * too, and the misfit checked the venue is the Event's club's. The races: a piste
 * of a copy's name added between Apply's last check and the write makes two pistes of one name,
 * as two organisers saving at once would; the owner counts the Event's pistes of the venue again
 * before it copies. A venue deleted since is the owner's 404, which names it by its id: it is
 * "the Event changed" in Apply's words instead, and nothing was written.
 */
async function linkVenue(
  venues: { ensureEventVenueLinked(eventId: string, venueId: string): Promise<void> },
  eventId: string,
  action: Action,
): Promise<void> {
  try {
    await venues.ensureEventVenueLinked(eventId, String(action['venueId']));
  } catch (error) {
    if (error instanceof NotFoundException) throw eventChanged(EVENT_CHANGED_IN_APPLY);
    throw error;
  }
}

export const LINK_VENUE: LiceKind = {
  faults: linkVenueFaults,
  misfit: linkMisfit,
  apply: (owners, eventId, _actorUserId, action) => linkVenue(owners.venues, eventId, action),
};

/** A `link_venue` action by name: the venue's name and the pistes it copies, as stored. */
export function readableLinkVenue(action: Action): ReadableDraftAction {
  const copies = isNames(action['copies']) ? action['copies'] : [];
  return {
    kind: 'link_venue',
    venue: plainText(action['venue']),
    copies: copies.map((name) => ({ name: plainText(name) })),
  };
}
