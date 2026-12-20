/**
 * people-drafts.ts — Claude's draft of people added to an Event (slice S6; rulings 1049, 1050, 1053,
 * 1061). Marie pastes 24 fighters and says "add them to the Lyon Open". The tool saves ONE draft and
 * answers it in words with a confirmation (`saveDraft`); her "yes" is `apply_draft`, whose `report`
 * says who was added, skipped or not saved.
 *
 * The order: the draft gate; the engine's checks of everybody named, before anything is saved (a
 * refused draft is stored whole, so an address typed in a name must never reach the save); then the
 * preview at the Event, which skips who is there already.
 *
 * An address goes in and never comes out: no refusal quotes one, and the draft's words say only
 * that a person has one.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  addPeopleAction,
  MAX_PEOPLE_PER_DRAFT,
  peopleToAdd,
} from '../../organizer-ai-assistant/people-add-action';
import { rowActionFaults } from '../../organizer-ai-assistant/row-actions';
import { previewPeople } from '../../persons/people-preview';
import type { PersonToAdd } from '../../persons/roster-rows';
import type { McpCaller, McpToolDeps } from '../mcp-server';
import {
  DRAFT_ANNOTATIONS,
  DRAFT_NEXT,
  draftGate,
  saveDraft,
  type DraftAnswer,
} from './draft-gate';
import { answer, isRefusal, slug, type McpRefusal } from './mcp-answer';

export interface DraftPeopleArgs {
  event: string;
  people: PersonToAdd[];
}

/** `draft_people`: people added to the Event, as one draft. */
export async function draftPeople(
  args: DraftPeopleArgs,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<DraftAnswer | McpRefusal> {
  const gate = await draftGate(args.event, caller, deps);
  if (isRefusal(gate)) return gate;
  const asked = addPeopleAction({ people: args.people });
  const faults = rowActionFaults(asked);
  if (faults.length > 0) {
    return { refusal: `MyClash cannot add these people: ${faults.join('; ')}.` };
  }
  const preview = await previewPeople(deps.supabase.service, gate.event.id, peopleToAdd(asked));
  if (preview.people.length === 0) {
    const names = preview.skipped.map(({ name }) => name).join(', ');
    return {
      refusal:
        `Nobody to add: ${gate.event.name} already has ${names} (matched by email, or by name ` +
        'for a person given with no email).',
    };
  }
  return saveDraft(gate, [addPeopleAction(preview)], caller, deps);
}

/**
 * Each text is a plain capped string: the engine's checks word what is wrong with one, by the
 * person's place in the list. The address is no `z.email()`, whose refusal is the SDK's own.
 */
const person = z.object({
  givenName: z.string().max(200),
  familyName: z.string().max(200),
  club: z.string().max(300).optional(),
  hemaRatingsId: z.string().max(200).optional(),
  email: z.string().max(500).optional(),
});

export function registerPeopleDrafts(
  server: McpServer,
  caller: McpCaller,
  deps: McpToolDeps,
): void {
  server.registerTool(
    'draft_people',
    {
      description:
        'Draft people added to an Event (`event` is its web address): `people`, 1 to 300, each a ' +
        '`givenName` and a `familyName`, and when known a `club`, a `hemaRatingsId` and an ' +
        '`email`. It puts nobody in a Tournament. Pass an email only when the person you talk to ' +
        'gave it to you, in `email` and nowhere else, and never repeat one. On yes, the address ' +
        "goes on the Event's roster, and for somebody new to MyClash on their Fighter profile. " +
        "The draft's copy is wiped at the answer, or within two days " +
        'without one; MyClash never shows an address back (`hasEmail` says there is one). ' +
        'Somebody already on the Event, or given twice, is skipped: matched by email when the ' +
        'list gives one, else by name. A club is the one of that name or exact abbreviation; any ' +
        'other name makes a new club, and one with no letter or digit ("-") is none. Tell the ' +
        'person who is skipped (`skipped`), each new club with the known one it looks like ' +
        '(`newClubs`: if they meant the known one, draft again with its name), and which club each ' +
        'abbreviation is (`knownClubs`). `sameName` marks a person whose name somebody on the ' +
        'Event, or earlier in the list, has already: it may be the same person, who would then be ' +
        'added twice. Ask about each of them before you take a yes, and draft again without the ' +
        'ones who are. A longer list goes in several drafts, each applied before the next.' +
        DRAFT_NEXT,
      inputSchema: {
        event: slug,
        people: z
          .array(person)
          .min(1)
          .max(MAX_PEOPLE_PER_DRAFT, `At most ${MAX_PEOPLE_PER_DRAFT} people in one draft.`),
      },
      annotations: DRAFT_ANNOTATIONS,
    },
    (input) => answer('draft_people', () => draftPeople(input, caller, deps)),
  );
}
