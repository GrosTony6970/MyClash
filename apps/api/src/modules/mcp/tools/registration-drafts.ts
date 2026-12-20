/**
 * registration-drafts.ts — Claude's draft of the Event's people registered in a Tournament (slice S6;
 * rulings 1049, 1050, 1061). Marie says "register these 24 in the Longsword Open". The tool saves ONE
 * draft and answers it in words with a confirmation (`saveDraft`); her "yes" is `apply_draft`, whose
 * `report` says who was registered, skipped or not.
 *
 * The order: the draft gate; the Tournament by its web address; a team Tournament and one that is over
 * refuse; then the people by name (`persons/person-by-name.ts`). Every problem of the list is said in
 * one refusal, so Claude corrects it once. Somebody entered already is skipped and said as they stand.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { isOver } from '../../../common/live-status';
import {
  MAX_ENTRANTS_PER_DRAFT,
  readEntryGround,
  readTournamentToEnter,
  registerAction,
  seedFaults,
  TOURNAMENT_OVER,
  type Entrant,
  type EntryGround,
  type Standing,
  type TournamentToEnter,
} from '../../organizer-ai-assistant/registrations-add-action';
import {
  eventPersonName,
  peopleByName,
  readEventPeople,
  shownName,
  type AskedPerson,
  type EventPerson,
} from '../../persons/person-by-name';
import type { McpCaller, McpToolDeps } from '../mcp-server';
import {
  DRAFT_ANNOTATIONS,
  draftGate,
  saveDraft,
  TOURNAMENT_DRAFT_NEXT,
  type DraftAnswer,
} from './draft-gate';
import { answer, isRefusal, slug, type McpRefusal } from './mcp-answer';
import { noTournamentRefusal, readableTournamentIn, type McpEvent } from './readable-event';

/** A person to register: by whole name, by club when two have it, and their seed when they have one. */
type AskedEntrant = AskedPerson & { seed?: number };

export interface DraftRegistrationsArgs {
  event: string;
  tournament: string;
  people: AskedEntrant[];
}

/** The Tournament the people are entered in, or why nobody is registered there from here. */
async function tournamentToEnter(
  event: McpEvent,
  tournamentSlug: string,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<TournamentToEnter | McpRefusal> {
  const found = await readableTournamentIn(event, tournamentSlug, caller, deps);
  if (isRefusal(found)) return found;
  const now = await readTournamentToEnter(deps.supabase.service, event.id, found.tournamentId);
  // Deleted between the two reads: the same refusal as a Tournament the Event never had.
  if (!now) return noTournamentRefusal(tournamentSlug, event);
  if (now.entrantKind === 'team') {
    return {
      refusal: `${titleOf(now)} is a team Tournament: its teams and their people are set in MyClash.`,
    };
  }
  return isOver(now.status) ? { refusal: TOURNAMENT_OVER.message } : now;
}

const titleOf = (tournament: TournamentToEnter) => shownName(tournament.name) ?? 'This Tournament';

/**
 * Who of the people found is entered, and who is left out: somebody in the Tournament already, as they
 * stand there, and somebody the list names twice.
 */
function sortOut(
  people: readonly (EventPerson | null)[],
  asked: readonly AskedEntrant[],
  standings: EntryGround['standings'],
) {
  const entrants: Entrant[] = [];
  const skipped: { name: string; reason: Standing | 'repeated_in_list' }[] = [];
  const seen = new Set<string>();
  for (const [index, person] of people.entries()) {
    if (!person) continue;
    const name = eventPersonName(person);
    const reason = seen.has(person.id) ? 'repeated_in_list' : standings.get(person.id);
    seen.add(person.id);
    const seed = asked[index]?.seed;
    if (reason) skipped.push({ name, reason });
    else entrants.push({ personId: person.id, name, ...(seed === undefined ? {} : { seed }) });
  }
  return { entrants, skipped };
}

/** More people to register than places left, or nothing. */
function placesFault({ places }: EntryGround, people: number, title: string): string[] {
  if (!places || people <= places.left) return [];
  const { left, maxParticipants } = places;
  return [
    `${title} has ${left} ${left === 1 ? 'place' : 'places'} left of ${maxParticipants}, and this ` +
      `list registers ${people}. Nobody is put on the waiting list from here: draft fewer people.`,
  ];
}

const STANDS: Readonly<Record<Standing | 'repeated_in_list', string>> = {
  repeated_in_list: 'given twice',
  registered: 'registered',
  checked_in: 'checked in',
  waitlist: 'on the waiting list',
  withdrawn: 'withdrawn',
  disqualified: 'disqualified',
};

/** `draft_registrations`: people of the Event registered in one Tournament, as one draft. */
export async function draftRegistrations(
  args: DraftRegistrationsArgs,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<DraftAnswer | McpRefusal> {
  const gate = await draftGate(args.event, caller, deps);
  if (isRefusal(gate)) return gate;
  const { event } = gate;
  const tournament = await tournamentToEnter(event, args.tournament, caller, deps);
  if (isRefusal(tournament)) return tournament;
  const db = deps.supabase.service;
  const [roster, ground] = await Promise.all([
    readEventPeople(db, event.id),
    readEntryGround(db, tournament.id),
  ]);
  const { people, problems } = peopleByName(roster, args.people, event.name);
  const { entrants, skipped } = sortOut(people, args.people, ground.standings);
  const all = [
    ...problems,
    ...seedFaults(entrants.map(({ seed }) => seed)).map((fault) => `${fault}.`),
    ...placesFault(ground, entrants.length, titleOf(tournament)),
  ];
  if (all.length > 0) return { refusal: all.join(' ') };
  if (entrants.length === 0) {
    const names = skipped.map(({ name, reason }) => `${name} (${STANDS[reason]})`).join(', ');
    return { refusal: `Nobody to register: ${titleOf(tournament)} already has ${names}.` };
  }
  return saveDraft(gate, [registerAction(tournament, entrants, skipped, ground)], caller, deps);
}

/** Plain capped strings: our own checks word what is wrong with one, and quote no address. */
const person = z.object({
  name: z.string().min(1).max(200),
  club: z.string().max(300).optional(),
  seed: z.number().int().min(1).optional(),
});

export function registerRegistrationDrafts(
  server: McpServer,
  caller: McpCaller,
  deps: McpToolDeps,
): void {
  server.registerTool(
    'draft_registrations',
    {
      description:
        "Draft people of an Event registered in one of its Tournaments: `event` is the Event's web " +
        "address and `tournament` the Tournament's (from event_info). `people` is 1 to 300 of " +
        '`{ name, club?, seed? }`: `name` the whole name, in any order (event_people gives them), ' +
        '`club` only to tell two people of one name apart ("no club" for the one who has none), ' +
        '`seed` only when the person gave one. Somebody not on the Event is added first with ' +
        'draft_people. Not for a team Tournament, nor for one that has ended. Tell the person who ' +
        'is registered, and who is left out and how they stand there already (`skipped`: ' +
        'registered, checked_in, waitlist, withdrawn or disqualified; this tool moves none of ' +
        'them, that is done in MyClash). Say `placesLeft`, the places there were before these ' +
        'people (null: no limit); a list longer than that is refused, and nobody is put on the ' +
        'waiting list. When `poolsMade` is true, say that the Pools are made already: these people ' +
        'are in no Pool until somebody puts them in one, on the Pools page of MyClash.' +
        TOURNAMENT_DRAFT_NEXT,
      inputSchema: {
        event: slug,
        tournament: slug,
        people: z
          .array(person)
          .min(1)
          .max(MAX_ENTRANTS_PER_DRAFT, `At most ${MAX_ENTRANTS_PER_DRAFT} people in one draft.`),
      },
      annotations: DRAFT_ANNOTATIONS,
    },
    (input) => answer('draft_registrations', () => draftRegistrations(input, caller, deps)),
  );
}
