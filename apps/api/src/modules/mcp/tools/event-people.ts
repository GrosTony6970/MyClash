/**
 * event-people.ts — `event_people`: who is on an Event's roster, and where each of them is entered
 * (slice S6, ruling 1061.9). Marie asks "who is on the Event but in no Tournament?" before she has
 * people registered.
 *
 * The bar is the roster page's own: any member of the Event's club (`assertEventMember`). The public
 * Tournament gate shows that same member every Tournament of the Event, a hidden one too
 * (`isInsider` asks the same role), so none is left out here.
 *
 * Names and words only: no address, no birth date and no id is read into the answer. The roster, the
 * Registrations and the team places are read whole, page after page: cut at 1000 rows, somebody
 * registered would read as in no Tournament. The Event's Tournaments, a few, are one plain read.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ForbiddenException } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { assertEventMember } from '../../../common/auth/event-authz';
import { databaseFailed, pagedReadOrFault } from '../../../common/database-failed';
import { fold } from '../../../common/fold';
import { plainText } from '../../../common/plain-text';
import { READ_PAGE } from '../../../common/postgrest-in-list';
import { readEveryRowById } from '../../../common/read-every-row-by-id';
import { readEveryRowOfListOrFault } from '../../../common/read-every-row-in-chunks';
import type { McpCaller, McpToolDeps } from '../mcp-server';
import { answer, slug, type McpRefusal } from './mcp-answer';
import { noEventRefusal, noTournamentRefusal, readableEventBySlug } from './readable-event';

/** How many people a call answers when the model names no `limit`. The bounds live in the schema. */
const DEFAULT_LIMIT = 100;

export interface EventPeopleArgs {
  event: string;
  tournament?: string;
  search?: string;
  limit?: number;
  offset?: number;
}

/**
 * How a person is in a Tournament: the status of their own entry, or the team they are on, with the
 * team's `status` when it is out (withdrawn or disqualified).
 */
type Entry = { status: string } | { team: string | null; status?: string };

export interface EventPeopleAnswer {
  event: string;
  /** How many people matched, before `limit` and `offset`. */
  total: number;
  people: {
    name: string | null;
    club: string | null;
    tournaments: ({ name: string | null; slug: string } & Entry)[];
  }[];
}

type PersonRow = {
  id: string;
  given_name: string;
  family_name: string;
  clubs: { name: string } | null;
};
type TournamentRow = { id: string; name: string; slug: string };
type EntryRow = { id: string; person_id: string; tournament_id: string };

/**
 * A stored name as Claude may read it: null when it holds an id, or an at sign. Somebody's address
 * typed in a name field is still their address.
 */
const shown = (value: unknown): string | null => {
  const name = plainText(value);
  return name && !name.includes('@') ? name : null;
};

async function everyPerson(db: SupabaseClient, eventId: string): Promise<PersonRow[]> {
  const { rows } = await pagedReadOrFault('the read of persons', () =>
    readEveryRowById<PersonRow>((after) => {
      const query = db
        .from('persons')
        .select('id, given_name, family_name, clubs ( name )')
        .eq('event_id', eventId)
        .order('id');
      return (after === undefined ? query : query.gt('id', after))
        .limit(READ_PAGE)
        .returns<PersonRow[]>();
    }),
  );
  return rows;
}

async function tournamentsOf(db: SupabaseClient, eventId: string): Promise<TournamentRow[]> {
  const { data, error } = await db
    .from('tournaments')
    .select('id, name, slug')
    .eq('event_id', eventId)
    .order('name');
  if (error) throw databaseFailed('the read of tournaments', error);
  return (data ?? []) as TournamentRow[];
}

/** Person id to Tournament id to entry: their Registrations, and the teams they are on now. */
async function entriesByPerson(
  db: SupabaseClient,
  tournaments: readonly TournamentRow[],
): Promise<Map<string, Map<string, Entry>>> {
  const ids = tournaments.map(({ id }) => id);
  const [registrations, seats] = await Promise.all([
    readEveryRowOfListOrFault<EntryRow & { status: string }>(
      'the read of registrations',
      ids,
      (piece) =>
        db
          .from('registrations')
          .select('id, person_id, tournament_id, status')
          .in('tournament_id', piece),
    ),
    readEveryRowOfListOrFault<
      EntryRow & { teams: { name: string; out_status: string | null } | null }
    >('the read of team_slots', ids, (piece) =>
      db
        .from('team_slots')
        .select('id, person_id, tournament_id, teams ( name, out_status )')
        .in('tournament_id', piece)
        .is('retired_at', null)
        .not('person_id', 'is', null),
    ),
  ]);
  const entries = new Map<string, Map<string, Entry>>();
  const enter = ({ person_id, tournament_id }: EntryRow, entry: Entry) => {
    const own = entries.get(person_id) ?? new Map<string, Entry>();
    entries.set(person_id, own.set(tournament_id, entry));
  };
  for (const row of registrations) enter(row, { status: row.status });
  for (const { teams: team, ...row } of seats) {
    const out = team?.out_status;
    enter(row, { team: shown(team?.name), ...(out ? { status: out } : {}) });
  }
  return entries;
}

/** Does a part of the name, in either order, or of the club read as `search`? */
function matches(person: PersonRow, search: string | undefined): boolean {
  if (!search) return true;
  const { given_name: given, family_name: family, clubs } = person;
  const part = fold(search.trim());
  return [`${given} ${family}`, `${family} ${given}`, clubs?.name ?? ''].some((words) =>
    fold(words).includes(part),
  );
}

/**
 * By family name, then given name. Two people of one name stay in the order of their ids, as they
 * were read (the sort is stable), so two pages never hold one of them twice.
 */
function byName(a: PersonRow, b: PersonRow): number {
  return (
    a.family_name.localeCompare(b.family_name, 'en', { sensitivity: 'base' }) ||
    a.given_name.localeCompare(b.given_name, 'en', { sensitivity: 'base' })
  );
}

/** The roster page's bar, as a refusal in words. Any other throw is a failed read. */
async function memberRefusal(
  event: { id: string; name: string },
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<McpRefusal | null> {
  try {
    await assertEventMember(deps, event.id, caller.userId);
    return null;
  } catch (refused) {
    if (!(refused instanceof ForbiddenException)) throw refused;
    return { refusal: `Only the organisation's members can see who is on ${event.name}.` };
  }
}

export async function eventPeople(
  args: EventPeopleArgs,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<EventPeopleAnswer | McpRefusal> {
  const event = await readableEventBySlug(args.event, caller, deps);
  if (!event) return noEventRefusal(args.event);
  const refusal = await memberRefusal(event, caller, deps);
  if (refusal) return refusal;

  const db = deps.supabase.service;
  const tournaments = await tournamentsOf(db, event.id);
  const asked = tournaments.find((tournament) => tournament.slug === args.tournament);
  if (args.tournament && !asked) return noTournamentRefusal(args.tournament, event);

  const [persons, entries] = await Promise.all([
    everyPerson(db, event.id),
    entriesByPerson(db, tournaments),
  ]);
  const matched = persons
    .filter((person) => !asked || entries.get(person.id)?.has(asked.id))
    .filter((person) => matches(person, args.search))
    .sort(byName);
  const from = args.offset ?? 0;
  return {
    event: event.name,
    total: matched.length,
    people: matched.slice(from, from + (args.limit ?? DEFAULT_LIMIT)).map((person) => ({
      name: shown(`${person.given_name} ${person.family_name}`.trim()),
      club: shown(person.clubs?.name),
      tournaments: tournaments.flatMap(({ id, name, slug: address }) => {
        const entry = entries.get(person.id)?.get(id);
        return entry ? [{ name: shown(name), slug: address, ...entry }] : [];
      }),
    })),
  };
}

export function registerEventPeople(server: McpServer, caller: McpCaller, deps: McpToolDeps): void {
  server.registerTool(
    'event_people',
    {
      description:
        "Who is on an Event's roster, by family name, named by the Event's slug (`event`, from " +
        'my_events): each person with their `club` and the Tournaments they are in. A Tournament ' +
        'has a `status` (registered, checked_in, waitlist, withdrawn or disqualified), or, for a ' +
        'team Tournament, the `team` the person is on, with a `status` only when that team is out ' +
        '(withdrawn or disqualified). An empty `tournaments` means they are on ' +
        'the Event and in no Tournament. Filter by `tournament` (slug: who is in it, whatever ' +
        'their status) and by `search` (a part of a name or of a club). `limit` is 1 to 300 ' +
        '(default 100); `total` counts the people before it, and `offset` skips the ones already ' +
        'read. A name MyClash cannot show is null. It never says an email or a birth date. For ' +
        "the organisation's members.",
      inputSchema: {
        event: slug,
        tournament: slug.optional(),
        search: z.string().min(1).max(200).optional(),
        limit: z.number().int().min(1).max(300).optional(),
        offset: z.number().int().min(0).optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (input) => answer('event_people', () => eventPeople(input, caller, deps)),
  );
}
