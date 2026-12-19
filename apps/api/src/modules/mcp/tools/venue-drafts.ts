/**
 * venue-drafts.ts — Claude's draft that links one of the club's venues to an Event (slice S4;
 * rulings 1049, 1050, 1057 choice 1; review M3, m3, m4). Marie tells Claude "use our venue Gymnase
 * Jean Moulin". The tool saves ONE draft and answers it in words with a confirmation
 * (`saveDraft`): the venue, and the pistes its link copies into the Event. Her "yes" is
 * `apply_draft`, which links it through the venues' owner, and only when the venue and its copies
 * are as she was shown (the engine's `venue-link-action.ts`). Creating a venue stays in MyClash.
 *
 * The order: the draft gate; the venue among the club's by name (case and accents ignored, an
 * exact name first); a venue already linked with nothing left to copy refuses; copies whose names
 * clash with the Event's pistes, or with each other, refuse, named; then the save.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { databaseFailed } from '../../../common/database-failed';
import { fold } from '../../../common/fold';
import { containsUuidShape } from '../../../common/uuid-shape';
import { plainText } from '../../organizer-ai-assistant/plain-text';
import {
  CLUB_VENUE_SELECT,
  linkVenueAction,
  venueLink,
  type ClubVenue,
} from '../../organizer-ai-assistant/venue-link-action';
import { namedBest } from '../../tournament-query/tournament-query.names';
import type { McpCaller, McpToolDeps } from '../mcp-server';
import {
  DRAFT_ANNOTATIONS,
  DRAFT_NEXT,
  draftGate,
  saveDraft,
  type DraftAnswer,
  type DraftGate,
} from './draft-gate';
import { answer, isRefusal, slug, type McpRefusal } from './mcp-answer';

export interface DraftVenueLinkArgs {
  event: string;
  venue: string;
}

/** The club's venues, by name. */
async function clubVenues(db: SupabaseClient, orgId: string): Promise<ClubVenue[]> {
  const { data, error } = await db
    .from('venues')
    .select(CLUB_VENUE_SELECT)
    .eq('organization_id', orgId)
    .order('name', { ascending: true });
  if (error) throw databaseFailed('the read of venues', error);
  return (data ?? []) as ClubVenue[];
}

/** Stored names as words: a name that holds an id is left out (`plainText`); `none` if none is left. */
const listed = (names: readonly string[], none = 'none') =>
  names.flatMap((name) => plainText(name) ?? []).join(', ') || none;

/** The club's name, for the refusal of a venue it does not have. */
async function clubName(db: SupabaseClient, orgId: string): Promise<string> {
  const { data, error } = await db
    .from('organizations')
    .select('name')
    .eq('id', orgId)
    .maybeSingle();
  if (error) throw databaseFailed('the read of organizations', error);
  return plainText((data as { name?: unknown } | null)?.name) ?? 'the club';
}

/** The venue `asked` names among the club's, or the refusal that lists them. */
async function venueByName(
  db: SupabaseClient,
  gate: DraftGate,
  asked: string,
): Promise<ClubVenue | McpRefusal> {
  const venues = await clubVenues(db, gate.orgId);
  const found = namedBest(venues, (venue) => fold(venue.name), fold(asked));
  if (found.length === 1) return found[0]!;
  const what = containsUuidShape(asked) ? 'of that name' : `named "${asked.trim()}"`;
  if (found.length === 0) {
    const club = await clubName(db, gate.orgId);
    const names = listed(venues.map((venue) => venue.name));
    return { refusal: `No venue ${what} in ${club}. Its venues: ${names}.` };
  }
  return { refusal: `Several venues are ${what}: ${listed(found.map((v) => v.name))}. Which one?` };
}

/** Whether the venue is linked to the Event already. */
async function isLinked(db: SupabaseClient, eventId: string, venueId: string): Promise<boolean> {
  const { data, error } = await db
    .from('event_venues')
    .select('id')
    .eq('event_id', eventId)
    .eq('venue_id', venueId)
    .limit(1);
  if (error) throw databaseFailed('the read of event_venues', error);
  return (data ?? []).length > 0;
}

/** `draft_venue_link`: one of the club's venues linked to the Event, as one draft. */
export async function draftVenueLink(
  args: DraftVenueLinkArgs,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<DraftAnswer | McpRefusal> {
  const gate = await draftGate(args.event, caller, deps);
  if (isRefusal(gate)) return gate;
  const db = deps.supabase.service;
  const venue = await venueByName(db, gate, args.venue);
  if (isRefusal(venue)) return venue;
  const name = plainText(venue.name) ?? 'This venue';
  const link = await venueLink(db, gate.event.id, venue);
  // Review m4: linked, and nothing left to copy, the draft would change nothing.
  if (link.copies.length === 0 && (await isLinked(db, gate.event.id, venue.id))) {
    return { refusal: `${gate.event.name} already uses ${name}, and it has no piste to copy.` };
  }
  if (link.clashes.length > 0) {
    // Review n1: clashing names may all hold an id; the words then never say "none".
    const clashes = listed(link.clashes, '');
    return {
      refusal:
        `${name} would copy pistes whose names ${gate.event.name} or the venue has already: ` +
        `${clashes || 'some of its pistes'}. Rename ${clashes || 'them'} first, then ask again.`,
    };
  }
  return saveDraft(gate, [linkVenueAction(venue, link)], caller, deps);
}

export function registerVenueDrafts(server: McpServer, caller: McpCaller, deps: McpToolDeps): void {
  server.registerTool(
    'draft_venue_link',
    {
      description:
        "Draft the link of one of the club's venues to an Event (`event` is its web address): " +
        "`venue` is the venue's name (case and accents ignored). A venue that hosts Tournaments " +
        'copies its pistes into the Event, once: the answer names them. Tell the person. A ' +
        'venue already linked with no piste left to copy refuses, and so do copies named as ' +
        "pistes of the Event: rename those first. Nothing is unlinked; a venue's creation stays " +
        'in MyClash.' +
        DRAFT_NEXT,
      inputSchema: { event: slug, venue: z.string().min(1).max(300) },
      annotations: DRAFT_ANNOTATIONS,
    },
    (input) => answer('draft_venue_link', () => draftVenueLink(input, caller, deps)),
  );
}
