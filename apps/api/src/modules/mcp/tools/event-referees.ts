/**
 * event-referees.ts — `event_referees`: who is on an Event's referee list, as the Referees page shows it
 * (slice S8, ruling 1063.9). Marie asks "who referees on Saturday, and who can direct?" before she has the
 * list changed or the referees of a Pool set: the names here are the ones those drafts take.
 *
 * The bar is the drafts' own, an admin of the organisation (ruling 1063.10). It writes nothing, so it
 * answers in maintenance and for an Event that is over. Names and words only: never a rating, an address
 * or an id.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ReadableRefereeDay } from '@myclash/types';
import { databaseFailed } from '../../../common/database-failed';
import { readableDays } from '../../organizer-ai-assistant/referee-roster-draft';
import { shownName } from '../../persons/person-by-name';
import { isRefereeBoardLocked } from '../../referees/referee-lock';
import type { McpCaller, McpToolDeps } from '../mcp-server';
import { adminOrganisation } from './draft-gate';
import { answer, isRefusal, slug, type McpRefusal } from './mcp-answer';
import { noEventRefusal, readableEventBySlug } from './readable-event';

export interface EventRefereesAnswer {
  event: string;
  /** The Event's first and last day: a referee's days are among them. */
  startDate: string;
  endDate: string;
  /** The plan is locked: the referees were told, and nobody changes it before an unlock. */
  locked: boolean;
  /** The roles of the Event. */
  roles: string[];
  referees: {
    name: string | null;
    club: string | null;
    roles: string[];
    /** Empty: every day of the Event. */
    days: ReadableRefereeDay[];
    /** The bouts they referee in the Event, fought or to come. */
    bouts: number;
  }[];
}

async function datesOf(deps: McpToolDeps, eventId: string) {
  const { data, error } = await deps.supabase.service
    .from('events')
    .select('start_date, end_date')
    .eq('id', eventId)
    .maybeSingle();
  if (error) throw databaseFailed('the read of events', error);
  const { start_date: startDate, end_date: endDate } = data as unknown as {
    start_date: string;
    end_date: string;
  };
  return { startDate, endDate };
}

const names = (all: readonly string[]): string[] =>
  all.map(shownName).filter((name): name is string => name !== null);

export async function eventReferees(
  args: { event: string },
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<EventRefereesAnswer | McpRefusal> {
  const event = await readableEventBySlug(args.event, caller, deps);
  if (!event) return noEventRefusal(args.event);
  const admin = await adminOrganisation(event, caller, deps, 'see the referee list of');
  if (isRefusal(admin)) return admin;
  const [dates, locked, skills, list] = await Promise.all([
    datesOf(deps, event.id),
    isRefereeBoardLocked(deps.supabase.service, event.id),
    deps.qualifications.listActiveEventSkills(event.id),
    deps.qualifications.listEventReferees(event.id, caller.userId),
  ]);
  const roleName = new Map(skills.map(({ id, name }) => [id, name]));
  const byName = [...list].sort((a, b) =>
    a.displayName.localeCompare(b.displayName, 'en', { sensitivity: 'base' }),
  );
  return {
    event: event.name,
    ...dates,
    locked,
    roles: names(skills.map(({ name }) => name)),
    referees: byName.map((referee) => ({
      name: shownName(referee.displayName),
      club: shownName(referee.clubLabel),
      // A role the Event hides is not offered, so it is not said.
      roles: names(referee.qualifications.flatMap(({ skillId }) => roleName.get(skillId) ?? [])),
      days: readableDays(referee.days),
      bouts: referee.totalMatchCount,
    })),
  };
}

export function registerEventReferees(
  server: McpServer,
  caller: McpCaller,
  deps: McpToolDeps,
): void {
  server.registerTool(
    'event_referees',
    {
      description:
        "Who is on an Event's referee list, by name, named by the Event's slug (`event`, from " +
        'my_events): each referee with their `club`, their `roles`, their `days` and how many `bouts` ' +
        'they referee at the Event, fought or to come. An empty `days` is every day; a day with `from` ' +
        "and `to` is those hours only, on the Event's clock. `roles` beside them are the roles the " +
        'Event has: draft_referee_roster and draft_pool_crew take these names. `locked` true: the ' +
        'referees were told their assignments, and nobody changes them before an unlock ' +
        '(draft_referee_unlock). ' +
        'Ratings are never said: they are on the Referees page. A name MyClash cannot show is null. ' +
        "For the organisation's admins.",
      inputSchema: { event: slug },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (input) => answer('event_referees', () => eventReferees(input, caller, deps)),
  );
}
