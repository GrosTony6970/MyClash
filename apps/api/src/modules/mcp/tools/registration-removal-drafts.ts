/**
 * registration-removal-drafts.ts — Claude's draft of people taken out of a Tournament (slice S6; rulings
 * 1049, 1050, 1061). Marie says "take Jean Martin out of the Longsword Open". The tool saves ONE draft
 * and answers it in words with a confirmation (`saveDraft`): who goes, and how many bouts not yet fought
 * go with them. Her "yes" is `apply_draft`.
 *
 * The order: the draft gate; the Tournament, as for `draft_registrations`; the people by name, over the
 * people entered there; then, for each person found, the owner's own checks with no write. Every problem
 * of the list is said in one refusal, the names first. Somebody named twice is taken out once.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { entriesIn } from '../../organizer-ai-assistant/registrations-add-action';
import {
  checkRemovals,
  MAX_REMOVALS_PER_DRAFT,
  unregisterAction,
  type Leaver,
} from '../../organizer-ai-assistant/registrations-remove-action';
import {
  peopleByName,
  readEventPeople,
  type AskedPerson,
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
import { individualTournament, titleOf } from './registration-drafts';

export interface DraftUnregistrationsArgs {
  event: string;
  tournament: string;
  people: AskedPerson[];
}

const OVER = 'This Tournament has ended or been archived: nobody can be taken out of it from here.';

/** What to do about each problem of the names: they are to be taken out. */
const ADVICE: Readonly<Record<PeopleProblemKind, string>> = {
  missing: 'event_people gives the names of the people entered there.',
  otherClub: 'Ask again with that club, or give no club.',
  several: 'Say which one with `club`.',
  twins: 'Take them out in MyClash.',
  hidden: 'Take them out in MyClash.',
};

/** `draft_unregistrations`: people taken out of one Tournament, as one draft. */
export async function draftUnregistrations(
  args: DraftUnregistrationsArgs,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<DraftAnswer | McpRefusal> {
  const gate = await draftGate(args.event, caller, deps);
  if (isRefusal(gate)) return gate;
  const { event } = gate;
  const tournament = await individualTournament(event, args.tournament, OVER, caller, deps);
  if (isRefusal(tournament)) return tournament;
  const db = deps.supabase.service;
  const [roster, entries] = await Promise.all([
    readEventPeople(db, event.id),
    entriesIn(db, tournament.id),
  ]);
  const entryOf = new Map(entries.map(({ person_id, id }) => [person_id, id]));
  const where = `in ${titleOf(tournament)}`;
  const { people, problems } = peopleByName(roster, args.people, where, ({ id }) =>
    entryOf.has(id),
  );
  const leavers = new Map<string, Leaver>();
  for (const person of people) {
    if (!person) continue;
    const { id, ...shown } = person;
    leavers.set(id, { registrationId: entryOf.get(id)!, ...shown });
  }
  const removals = await checkRemovals(deps.assignments, [...leavers.values()]);
  const all = [
    ...problems.map(({ kind, words }) => `${words} ${ADVICE[kind]}`),
    ...removals.refusals.map(({ message }) => message),
    // Taken out by hand while the list was read.
    ...(removals.gone ? ['Somebody of the list has just left the Tournament. Ask again.'] : []),
  ];
  if (all.length > 0) return { refusal: all.join(' ') };
  return saveDraft(
    gate,
    [unregisterAction(tournament, [...leavers.values()], removals)],
    caller,
    deps,
  );
}

/** Plain capped strings: our own checks word what is wrong with one, and quote no address. */
const person = z.object({
  name: z.string().min(1).max(200),
  club: z.string().max(300).optional(),
});

export function registerRemovalDrafts(
  server: McpServer,
  caller: McpCaller,
  deps: McpToolDeps,
): void {
  server.registerTool(
    'draft_unregistrations',
    {
      description:
        "Draft people taken out of one Tournament of an Event: `event` is the Event's web address " +
        "and `tournament` the Tournament's (from event_info). `people` is 1 to 20 of " +
        '`{ name, club? }`, as for draft_registrations: the whole name of somebody entered there, ' +
        'the waiting list included, and `club` only to tell two people of one name apart. Not for a ' +
        'team Tournament (draft_teams; a whole team goes out with draft_team_out), nor for one that has ended. They leave the Tournament, its Pools and its ' +
        'bracket, and stay on the Event. Their bouts not yet fought are deleted: tell the person ' +
        'how many (`bouts`, of each and in all; two people of the list may share one). Deleting ' +
        'the last bout not yet fought can end the Tournament. Nobody moves up from the waiting ' +
        'list. Refused for somebody who fights or referees there in a bout that has started or ' +
        'ended, or whom a forfeit names: they are withdrawn in MyClash instead, and the results ' +
        'stay. Somebody given with a `club` (null: no club) shares their name with another person ' +
        'of the Event: say the club.' +
        TOURNAMENT_DRAFT_NEXT,
      inputSchema: {
        event: slug,
        tournament: slug,
        people: z
          .array(person)
          .min(1)
          .max(MAX_REMOVALS_PER_DRAFT, `At most ${MAX_REMOVALS_PER_DRAFT} people in one draft.`),
      },
      annotations: DRAFT_ANNOTATIONS,
    },
    (input) => answer('draft_unregistrations', () => draftUnregistrations(input, caller, deps)),
  );
}
