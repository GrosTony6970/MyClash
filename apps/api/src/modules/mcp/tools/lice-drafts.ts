/**
 * lice-drafts.ts — Claude's drafts of an Event's pistes (slice S4; rulings 1049, 1050, 1057).
 * Marie tells Claude "add four pistes: Piste 1 to Piste 4, Piste 1 in red". The tool saves ONE
 * draft and answers it in words with a confirmation (`saveDraft`); her "yes" is `apply_draft`,
 * which adds them through the pistes' owner, and only when no piste of the Event has taken one of
 * the names since (the engine's `lice-actions.ts`).
 *
 * The order: the draft gate (maintenance first; the Event by its web address through the public
 * Event gate; an admin or owner of its club; an Event that is over refuses); the engine's checks
 * of what is asked (the names and colours by the piste form's own rules, no name given twice);
 * the Event's pistes as they are now (a name it has refuses); then the save.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { readEventPistes } from '../../lices/lice-by-name';
import {
  createLicesAction,
  liceActionFaults,
  MAX_PISTES_PER_DRAFT,
  takenPisteNames,
} from '../../organizer-ai-assistant/lice-actions';
import type { McpCaller, McpToolDeps } from '../mcp-server';
import {
  DRAFT_ANNOTATIONS,
  DRAFT_NEXT,
  draftGate,
  saveDraft,
  type DraftAnswer,
} from './draft-gate';
import { answer, isRefusal, slug, type McpRefusal } from './mcp-answer';

export interface DraftPistesArgs {
  event: string;
  pistes: Array<{ name: string; color?: string }>;
}

/** `draft_pistes`: new pistes at the Event, after its last one, as one draft. */
export async function draftPistes(
  args: DraftPistesArgs,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<DraftAnswer | McpRefusal> {
  const gate = await draftGate(args.event, caller, deps);
  if (isRefusal(gate)) return gate;
  const action = createLicesAction(args.pistes);
  const faults = liceActionFaults(action);
  if (faults.length > 0) {
    return { refusal: `MyClash cannot add these pistes: ${faults.join('; ')}.` };
  }
  const taken = takenPisteNames(
    await readEventPistes(deps.supabase.service, gate.event.id),
    action,
  );
  if (taken.length > 0) {
    const names = taken.map((name) => `"${name}"`).join(', ');
    return {
      refusal: `${gate.event.name} already has a piste named ${names}: give each new piste a name the Event does not have.`,
    };
  }
  return saveDraft(gate, [action], caller, deps);
}

const newPiste = z.object({
  name: z.string().max(200),
  color: z.string().max(20).optional(),
});

export function registerLiceDrafts(server: McpServer, caller: McpCaller, deps: McpToolDeps): void {
  server.registerTool(
    'draft_pistes',
    {
      description:
        'Draft new pistes at an Event (`event` is its web address): `pistes`, 1 to 50, each a ' +
        '`name` (1 to 100 characters) and an optional `color` as #rrggbb. They go after the ' +
        "Event's last piste, in the order given, with no venue. A name the Event already has, " +
        'or one given twice, refuses (case, accents and spaces ignored): Claude names pistes by ' +
        'name, so two must never share one. The answer names each piste and its colour.' +
        DRAFT_NEXT,
      inputSchema: {
        event: slug,
        pistes: z
          .array(newPiste)
          .min(1)
          .max(MAX_PISTES_PER_DRAFT, `At most ${MAX_PISTES_PER_DRAFT} pistes in one draft.`),
      },
      annotations: DRAFT_ANNOTATIONS,
    },
    (input) => answer('draft_pistes', () => draftPistes(input, caller, deps)),
  );
}
