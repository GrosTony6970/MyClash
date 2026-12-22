/**
 * registration-drafts.ts — Claude's draft of the Event's people registered in a Tournament (slice S6;
 * rulings 1049, 1050, 1061). Marie says "register these 24 in the Longsword Open". The tool saves ONE
 * draft and answers it in words with a confirmation (`saveDraft`); her "yes" is `apply_draft`, whose
 * `report` says who was registered, skipped or not.
 *
 * The order: the draft gate; the Tournament by its web address; a team Tournament and one that is over
 * refuse; then the people by name (`persons/person-by-name.ts`, which says what is wrong; the advice is
 * here). Every problem of the list is said in one refusal, so Claude corrects it once; the places are
 * counted once every name is one person. Somebody entered already is skipped and said as they stand.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { DraftSkipReason } from '@myclash/types';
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
import { skipOf } from '../../organizer-ai-assistant/draft-report';
import {
  peopleByName,
  personWords,
  readEventPeople,
  shownName,
  type AskedPerson,
  type PeopleFound,
  type PeopleProblemKind,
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

/**
 * The Tournament people are registered in or taken out of, or why its people are not changed from here:
 * one of teams, or one that is over (`over`: the refusal's words).
 */
export async function individualTournament(
  event: McpEvent,
  tournamentSlug: string,
  over: string,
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
      refusal: `${titleOf(now)} is a team Tournament: put people on its teams, or take them off, with draft_teams; a whole team goes out with draft_team_out.`,
    };
  }
  return isOver(now.status) ? { refusal: over } : now;
}

export const titleOf = (tournament: TournamentToEnter): string =>
  shownName(tournament.name) ?? 'This Tournament';

/** What to do about each problem of the names: they are to be registered. */
const ADVICE: Readonly<Record<PeopleProblemKind, string>> = {
  missing: 'Add them first with draft_people, or correct the name.',
  otherClub: 'Ask again with that club, or give no club.',
  several: 'Say which one with `club`.',
  twins: 'Register them in MyClash.',
  hidden: 'Register them in MyClash.',
};

/**
 * Who of the people found is entered, and who is left out: somebody in the Tournament already, as they
 * stand there, and somebody the list names twice. `seeds`: those of the entrants and of whoever was not
 * found, so a seed given twice is said in the first refusal.
 */
function sortOut(
  people: PeopleFound['people'],
  asked: readonly AskedEntrant[],
  standings: EntryGround['standings'],
) {
  const entrants: Entrant[] = [];
  const skipped: ReturnType<typeof skipOf>[] = [];
  const seeds: (number | undefined)[] = [];
  const seen = new Set<string>();
  for (const [index, person] of people.entries()) {
    const seed = asked[index]?.seed;
    if (!person) {
      seeds.push(seed);
      continue;
    }
    const { id, ...shown } = person;
    const reason = seen.has(id) ? 'repeated_in_list' : standings.get(id);
    seen.add(id);
    if (reason) {
      skipped.push(skipOf(shown, reason));
      continue;
    }
    seeds.push(seed);
    entrants.push({ personId: id, ...shown, ...(seed === undefined ? {} : { seed }) });
  }
  return { entrants, skipped, seeds };
}

/** More people to register than places left, or nothing. */
function placesFault({ places }: EntryGround, people: number, title: string): string[] {
  if (!places || people <= places.left) return [];
  const { left, maxParticipants } = places;
  return [
    `${title} has ${left} ${left === 1 ? 'place' : 'places'} left of ${maxParticipants}, and this ` +
      `list registers ${people}. Nobody is put on the waiting list from here: draft fewer people, or ` +
      'make room in MyClash first.',
  ];
}

const STANDS: Readonly<Record<Standing, string>> = {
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
  const over = TOURNAMENT_OVER.message;
  const tournament = await individualTournament(event, args.tournament, over, caller, deps);
  if (isRefusal(tournament)) return tournament;
  const db = deps.supabase.service;
  const [roster, ground] = await Promise.all([
    readEventPeople(db, event.id),
    readEntryGround(db, tournament.id),
  ]);
  const { people, problems } = peopleByName(roster, args.people, `on ${event.name}`);
  const { entrants, skipped, seeds } = sortOut(people, args.people, ground.standings);
  const all = [
    ...problems.map(({ kind, words }) => `${words} ${ADVICE[kind]}`),
    ...seedFaults(seeds).map((fault) => `${fault}.`),
    // While a name is open, how many are to register is not known.
    ...(problems.length > 0 ? [] : placesFault(ground, entrants.length, titleOf(tournament))),
  ];
  if (all.length > 0) return { refusal: all.join(' ') };
  if (entrants.length === 0) {
    const stands = (reason: DraftSkipReason) => STANDS[reason as Standing];
    // Whoever is given twice is said once, as they stand.
    const names = skipped
      .filter(({ reason }) => reason !== 'repeated_in_list')
      .map((skip) => personWords(skip, stands(skip.reason)));
    return {
      refusal: `Nobody to register: ${titleOf(tournament)} already has ${names.join(', ')}.`,
    };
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
        'draft_people. Not for a team Tournament (draft_teams), nor for one that has ended. Tell the person who ' +
        'is registered, and who is left out and how they stand there already (`skipped`: ' +
        'registered, checked_in, waitlist, withdrawn or disqualified; this tool moves none of ' +
        'them, that is done in MyClash). Somebody given with a `club` (null: no club) shares their ' +
        'name with another person of the Event: say the club. Say `placesLeft`, the places there ' +
        'were before this draft (null: no limit); a list longer than that is refused, and nobody is ' +
        'put on the waiting list. `seedTaken`: somebody in the Tournament has that seed already; ' +
        'say it, it is allowed. When `poolsMade` is true, say that the Pools are made already: ' +
        'whoever is registered now is in no Pool until somebody puts them in one, on the Pools page ' +
        'of MyClash, and a Pool takes somebody only until its first bout is fought. When ' +
        '`bracketMade` is true, say that the bracket is drawn already, and that they are in no bout ' +
        'of it.' +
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
