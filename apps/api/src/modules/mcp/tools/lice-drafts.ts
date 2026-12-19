/**
 * lice-drafts.ts — Claude's drafts of an Event's pistes (slice S4; rulings 1049, 1050, 1057).
 * Marie tells Claude "add four pistes: Piste 1 to Piste 4, Piste 1 in red", then "rename Piste 4
 * to Finals piste", then "delete Piste 3". Each tool saves ONE draft and answers it in words with a confirmation
 * (`saveDraft`); her "yes" is `apply_draft`, which writes through the pistes' owner, and only
 * when the Event's pistes still fit what she was shown (the engine's `lice-actions.ts`).
 *
 * The order: the draft gate (maintenance first; the Event by its web address through the public
 * Event gate; an admin or owner of its club; an Event that is over refuses); a piste by its name
 * (`lice-by-name.ts`); the engine's checks of what is asked (the names and colours by the piste
 * form's own rules, no name given twice); the Event's pistes as they are now (a name another piste
 * has refuses); then the save.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { pisteByName, readEventPistes } from '../../lices/lice-by-name';
import { pisteReach } from '../../lices/piste-bouts';
import {
  createLicesAction,
  MAX_PISTES_PER_DRAFT,
  pisteNameTaken,
  renameLiceAction,
  renameMisfit,
  takenPisteNames,
} from '../../organizer-ai-assistant/lice-actions';
import { deleteLiceAction } from '../../organizer-ai-assistant/lice-delete-action';
import { rowActionFaults } from '../../organizer-ai-assistant/row-actions';
import { plainText } from '../../../common/plain-text';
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

/** The refusal of a name the Event's pistes have, in the engine's own sentence, then what to do. */
const takenRefusal = (eventName: string, names: readonly string[], next: string): McpRefusal => ({
  refusal: `${pisteNameTaken(eventName, names)}: ${next}.`,
});

/** The rename and the delete pick one of two pistes of a name by its venue (review M3). */
const BY_VENUE = { byVenue: true };

/** `draft_pistes`: new pistes at the Event, after its last one, as one draft. */
export async function draftPistes(
  args: DraftPistesArgs,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<DraftAnswer | McpRefusal> {
  const gate = await draftGate(args.event, caller, deps);
  if (isRefusal(gate)) return gate;
  const action = createLicesAction(args.pistes);
  const faults = rowActionFaults(action);
  if (faults.length > 0) {
    return { refusal: `MyClash cannot add these pistes: ${faults.join('; ')}.` };
  }
  const pistes = await readEventPistes(deps.supabase.service, gate.event.id);
  const taken = takenPisteNames(pistes, action);
  if (taken.length > 0) {
    return takenRefusal(
      gate.event.name,
      taken,
      'give each new piste a name the Event does not have',
    );
  }
  return saveDraft(gate, [action], caller, deps);
}

export interface DraftPisteRenameArgs {
  event: string;
  /** The piste's name now; with its venue in brackets when two pistes share the name. */
  piste: string;
  name: string;
}

/** `draft_piste_rename`: one piste's new name, as one draft. */
export async function draftPisteRename(
  args: DraftPisteRenameArgs,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<DraftAnswer | McpRefusal> {
  const gate = await draftGate(args.event, caller, deps);
  if (isRefusal(gate)) return gate;
  const pistes = await readEventPistes(deps.supabase.service, gate.event.id);
  const piste = pisteByName(pistes, args.piste, gate.event.name, BY_VENUE);
  if (isRefusal(piste)) return piste;
  const action = renameLiceAction(piste, args.name);
  const faults = rowActionFaults(action);
  if (faults.length > 0) {
    return { refusal: `MyClash cannot rename this piste: ${faults.join('; ')}.` };
  }
  // Built from the pistes now, the action is as shown: what can misfit is a name another has.
  const misfit = renameMisfit(pistes, action);
  if (misfit && 'conflict' in misfit) {
    const next = 'give the piste a name the Event does not have';
    return takenRefusal(gate.event.name, [String(action['name'])], next);
  }
  return saveDraft(gate, [action], caller, deps);
}

export interface DraftPisteDeleteArgs {
  event: string;
  /** The piste's name; with its venue in brackets when two pistes share the name. */
  piste: string;
}

/**
 * `draft_piste_delete`: one piste deleted, as one draft that holds what the delete reaches. A
 * piste where a bout has been fought is refused here, before any draft: its owner never deletes it.
 */
export async function draftPisteDelete(
  args: DraftPisteDeleteArgs,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<DraftAnswer | McpRefusal> {
  const gate = await draftGate(args.event, caller, deps);
  if (isRefusal(gate)) return gate;
  const db = deps.supabase.service;
  const pistes = await readEventPistes(db, gate.event.id);
  const piste = pisteByName(pistes, args.piste, gate.event.name, BY_VENUE);
  if (isRefusal(piste)) return piste;
  const reach = await pisteReach(db, piste.id);
  if (reach.fought) {
    const name = plainText(piste.name);
    return {
      refusal:
        `A bout has been fought on ${name ? `the piste ${name}` : 'this piste'} at ` +
        `${gate.event.name}: MyClash never deletes it, because its results name it.`,
    };
  }
  return saveDraft(gate, [deleteLiceAction(piste, reach)], caller, deps);
}

const newPiste = z.object({
  name: z.string().max(200),
  color: z.string().max(20).optional(),
});

/** A rename or a delete takes one piste: a new draft of its kind replaces the one not applied. */
const ONE_AT_A_TIME =
  ' One piste at a time: apply this one before you draft the next, or the next replaces it.';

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
  registerOnePisteDrafts(server, caller, deps);
}

/** The drafts of one piste each: its rename and its delete. */
function registerOnePisteDrafts(server: McpServer, caller: McpCaller, deps: McpToolDeps): void {
  server.registerTool(
    'draft_piste_rename',
    {
      description:
        "Draft a new name for one of an Event's pistes (`event` is its web address): `piste` is " +
        'its whole name now (when two pistes share it, as the refusal shows them: the name with ' +
        'its venue in brackets), `name` the new one (1 to 100 characters). A name another piste ' +
        'of the Event has refuses (case, accents and spaces ignored). Tell the person that a ' +
        'piste screen open on the old name stops showing the piste: it must be opened again ' +
        'under the new name.' +
        ONE_AT_A_TIME +
        DRAFT_NEXT,
      inputSchema: {
        event: slug,
        piste: z.string().min(1).max(300),
        name: z.string().max(200),
      },
      annotations: DRAFT_ANNOTATIONS,
    },
    (input) => answer('draft_piste_rename', () => draftPisteRename(input, caller, deps)),
  );
  server.registerTool(
    'draft_piste_delete',
    {
      description:
        "Draft the delete of one of an Event's pistes (`event` is its web address): `piste` is " +
        'its whole name (when two pistes share it, as the refusal shows them: the name with its ' +
        'venue in brackets). A piste where a bout has been fought is never deleted: the answer ' +
        'refuses it. The draft counts its bouts not yet fought, which lose their piste, and its ' +
        'scoring logins, which lose it: tell the person both, and that a piste screen open on ' +
        'it stops showing it.' +
        ONE_AT_A_TIME +
        DRAFT_NEXT,
      inputSchema: { event: slug, piste: z.string().min(1).max(300) },
      annotations: DRAFT_ANNOTATIONS,
    },
    (input) => answer('draft_piste_delete', () => draftPisteDelete(input, caller, deps)),
  );
}
