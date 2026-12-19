import {
  cardOf,
  formatOrDamaged,
  type FormatEnding,
  type FormatStart,
} from '@myclash/types/tournament-format';
import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed } from '../../../common/database-failed';
import { plainText } from '../../../common/plain-text';
import { normalizeRulesetVersion } from '../../events/ruleset-row-projection';
import { storedKind, type EntrantKind } from '../../events/tournament-kind';
import type { McpCaller, McpToolDeps } from '../mcp-server';
import { cardName } from './format-help';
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
  tournaments: TournamentInfo[];
}

/** A Tournament's format: its card's name ("Custom" for a mix no card has) and its parts. */
export interface FormatInfo {
  name: string;
  start: FormatStart;
  poolRounds: number;
  ending: FormatEnding;
  /** What "Generate pools" and "Generate bracket" start from; null: the page's own. */
  poolSize: number | null;
  bracketSize: number | null;
}

/**
 * A Tournament and its settings (slice S5, ruling 1059.8): Claude reads them before it drafts a
 * change. Names and values only, never an id.
 */
export interface TournamentInfo {
  /**
   * Null when the stored name cannot be shown (it holds an id): the Tournament is still listed,
   * by its `slug`.
   */
  name: string | null;
  slug: string;
  weapon: string | null;
  status: string;
  kind: EntrantKind;
  /** A team Tournament's team size; null for an individual one, or none set. */
  teamSize: number | null;
  /** Null when the stored format cannot be read (ruling 69): MyClash's Format tab says so. */
  format: FormatInfo | null;
  /** The version as the rulesets registry names it (`normalizeRulesetVersion`: "1" is "1.0.0"). */
  ruleset: { code: string | null; version: string | null };
  /** The most entrants it takes, and the most on its waiting list; null: no cap. */
  maxEntrants: number | null;
  maxWaitlist: number | null;
  color: string | null;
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

/** The Tournament row fields this tool shows; `listTournaments` carries many more (`*`). */
interface ListedTournament {
  name: string;
  slug: string;
  weapon: string | null;
  status: string;
  entrant_kind: unknown;
  team_default_size: number | null;
  format_json: unknown;
  ruleset_code: string | null;
  ruleset_version: string | null;
  max_participants: number | null;
  max_waitlist: number | null;
  color: string | null;
}

/** A stored format in words, through S2's card names; null when it cannot be read. */
function formatInfo(stored: unknown): FormatInfo | null {
  const format = formatOrDamaged(stored);
  if (format === 'damaged') return null;
  const { start, poolRounds, ending, poolSize, bracketSize } = format;
  return { name: cardName(cardOf(format)), start, poolRounds, ending, poolSize, bracketSize };
}

/** A listed Tournament and its settings, field by field: no id leaves. */
function tournamentInfo(t: ListedTournament): TournamentInfo {
  return {
    name: plainText(t.name) ?? null,
    slug: t.slug,
    weapon: t.weapon ?? null,
    status: t.status,
    kind: storedKind(t.entrant_kind),
    teamSize: t.team_default_size ?? null,
    format: formatInfo(t.format_json),
    ruleset: {
      code: t.ruleset_code ?? null,
      version: t.ruleset_version ? normalizeRulesetVersion(t.ruleset_version) : null,
    },
    maxEntrants: t.max_participants ?? null,
    maxWaitlist: t.max_waitlist ?? null,
    color: t.color ?? null,
  };
}

/**
 * An Event's front page: its dates, place and the Tournaments the person may see, each with its
 * settings. The Tournaments are the ones the Event's pages show this person (`listTournaments`,
 * rulings 81-83): the public ones, and to a member of the Event's club its draft ones too.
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
    tournaments: rows.map(tournamentInfo),
  };
}
