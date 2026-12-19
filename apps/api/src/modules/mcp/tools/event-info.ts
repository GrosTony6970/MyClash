import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed } from '../../../common/database-failed';
import { plainText } from '../../organizer-ai-assistant/plain-text';
import type { McpCaller, McpToolDeps } from '../mcp-server';
import type { McpRefusal } from './mcp-answer';
import { noEventRefusal, readableEventBySlug } from './readable-event';

export interface EventInfoAnswer {
  name: string;
  slug: string;
  startDate: string | null;
  endDate: string | null;
  status: string;
  /** The Event's own IANA zone; its dates and times are read on that clock. */
  timezone: string;
  city: string | null;
  country: string | null;
  /**
   * The Event's pistes by name, in the board's order (slice S4, ruling 1057 choice 7): Claude
   * names one this way to rename or delete it. A name that holds an id is left out.
   */
  pistes: string[];
  tournaments: { name: string; slug: string; weapon: string | null; status: string }[];
}

/**
 * The Event's piste names, by `sort_order`, then `id` so two of one order keep one order. The
 * public piste read gives the same visitors these names. A failed read throws.
 */
async function pisteNames(db: SupabaseClient, eventId: string): Promise<string[]> {
  const { data, error } = await db
    .from('lices')
    .select('name')
    .eq('event_id', eventId)
    .order('sort_order', { ascending: true })
    .order('id', { ascending: true });
  if (error) throw databaseFailed('the read of lices', error);
  return ((data ?? []) as Array<{ name: unknown }>).flatMap((row) => plainText(row.name) ?? []);
}

/** The Tournament row fields this tool shows; `listTournaments` carries many more. */
interface ListedTournament {
  name: string;
  slug: string;
  weapon: string | null;
  status: string;
}

/**
 * An Event's public front page: its dates, place and the Tournaments the person may see. The
 * Tournament list is the one the public Event page shows, so a draft Tournament is left out.
 */
export async function eventInfo(
  eventSlug: string,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<EventInfoAnswer | McpRefusal> {
  const event = await readableEventBySlug(eventSlug, caller, deps);
  if (!event) return noEventRefusal(eventSlug);

  const rows = (await deps.events.listTournaments(event.id, {
    userId: caller.userId,
    staff: null,
  })) as unknown as ListedTournament[];
  return {
    name: event.name,
    slug: event.slug,
    startDate: event.startDate,
    endDate: event.endDate,
    status: event.status,
    timezone: event.timezone,
    city: event.city,
    country: event.country,
    pistes: await pisteNames(deps.supabase.service, event.id),
    tournaments: rows.map((t) => ({
      name: t.name,
      slug: t.slug,
      weapon: t.weapon ?? null,
      status: t.status,
    })),
  };
}
