/**
 * auto-assign-draft.ts — `draft_auto_assign_referees`, Claude's draft of the plan of auto-assign (slice S8;
 * rulings 1049, 1050, 1063.7). Marie says "fill the referees". The tool saves ONE draft of the plan the
 * referee board makes now, and answers it in words with a confirmation (`saveDraft`); her "yes" is
 * `apply_draft`, which writes that plan or nothing (`auto-assign-action.ts`).
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { autoAssignAction } from '../../organizer-ai-assistant/auto-assign-action';
import { MAX_PLACES_PER_PLAN } from '../../organizer-ai-assistant/auto-assign-draft';
import type { McpCaller, McpToolDeps } from '../mcp-server';
import {
  DRAFT_ANNOTATIONS,
  DRAFT_NEXT,
  draftGate,
  saveDraft,
  type DraftAnswer,
} from './draft-gate';
import { answer, isRefusal, slug, type McpRefusal } from './mcp-answer';

/** `draft_auto_assign_referees`: the plan of auto-assign as it is now, as one draft. */
export async function draftAutoAssignReferees(
  { event }: { event: string },
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<DraftAnswer | McpRefusal> {
  const gate = await draftGate(event, caller, deps);
  if (isRefusal(gate)) return gate;
  const { refereeBoard, qualifications } = deps;
  const built = await autoAssignAction({
    db: deps.supabase.service,
    owners: { refereeBoard, qualifications },
    eventId: gate.event.id,
  });
  if ('refusal' in built) return { refusal: built.refusal.message };
  return saveDraft(gate, [built.action], caller, deps);
}

export function registerAutoAssignDraft(
  server: McpServer,
  caller: McpCaller,
  deps: McpToolDeps,
): void {
  server.registerTool(
    'draft_auto_assign_referees',
    {
      description:
        "Draft MyClash's own plan of the referees of a whole Event: `event` is the Event's web address " +
        '(my_events). MyClash fills the places of each Pool, Swiss round and bracket bout that has not ' +
        'started, and may put somebody else where it put a referee before; an assignment made by hand ' +
        'stays. It picks among the people of the referee list who have the role (draft_referee_roster), ' +
        'and never somebody who fights, referees or teaches at that time, or whom a rule of the Event ' +
        'would have you confirm. Tell the person, for each of `units` with its start (`start` is UTC, ' +
        "`timezone` the Event's own zone): each place that changes, by its name or its `roles`, who takes " +
        'it (`takes`; `role` and `bouts` only when it is not the whole place) and who goes (`leaves`); and ' +
        'each `empty` place, for `some` of its bouts or `all`, with its reasons in their `words`. ' +
        '`uncheckedFighters`: MyClash cannot check a team there; say the `notice` too, it blocks nothing. ' +
        'Then how many others stay as they are (`unitsAsTheyAre`), how many assignments made by hand stay ' +
        '(`keptByHand`), and how many Pools, rounds and bouts have started and are left alone ' +
        '(`startedUnits`). The plan is whole here. When it is too long to say, never cut it in silence: say ' +
        'how many places change and how many stay empty, name what you left out by Tournament, and offer ' +
        'to say any of it; the draft history of the Event in MyClash shows it whole too. Somebody given ' +
        'with a `club` (null: no club) shares their name with another person: say the club. Refused: ' +
        'nothing would change; the referees are locked; a draft of more than ' +
        `${MAX_PLACES_PER_PLAN} places, counting each place that changes or stays empty (the places the ` +
        'draft holds, as the yes counts them; the places that stay as they are do not count): that is ' +
        'done on the Referees page. The yes writes this plan whole, or ' +
        'nothing when a referee, a bout or a start moved since: then ask for it again.' +
        DRAFT_NEXT,
      inputSchema: { event: slug },
      annotations: DRAFT_ANNOTATIONS,
    },
    (input) =>
      answer('draft_auto_assign_referees', () => draftAutoAssignReferees(input, caller, deps)),
  );
}
