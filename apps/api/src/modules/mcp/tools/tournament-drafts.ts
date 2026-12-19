/**
 * tournament-drafts.ts — Claude's drafts of a Tournament (slice S5; rulings 1049, 1050, 1058,
 * 1059). Marie tells Claude "publish the Longsword Open": until then it is a hidden draft, and
 * nobody can register. The tool saves ONE draft and answers it in words with a confirmation
 * (`saveDraft`); her "yes" is `apply_draft`, which writes through the Tournament's own Publish or
 * Unpublish, and only when the Tournament still is as she was shown (the engine's
 * `tournament-status-action.ts`).
 *
 * The order: the draft gate (maintenance first; the Event by its web address through the public
 * Event gate; an admin or owner of its club; an Event that is over refuses); a status Claude may
 * set; the Tournament by its web address in the Event (`readableTournamentIn`: an admin is a club
 * member, so a draft Tournament is found); the Tournament as it is now; the engine's check (the
 * status rule); then the save.
 *
 * "Delete the Sabre Open" (`draft_tournament_delete`, ruling 1059.6) goes the same way, with the
 * Delete button's own rules in place of the status rule (`tournamentDeleteRefusal`), and the
 * counts of what goes with it stored in the draft (`tournament-delete-action.ts`).
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { plainText } from '../../../common/plain-text';
import { tournamentDeleteRefusal } from '../../events/tournament-delete-rules';
import { rowActionFaults } from '../../organizer-ai-assistant/row-actions';
import {
  deleteTournamentAction,
  TOURNAMENT_DELETE_REFUSALS,
  tournamentReach,
} from '../../organizer-ai-assistant/tournament-delete-action';
import {
  eventIsPublic,
  readTournamentNow,
  tournamentStatusAction,
} from '../../organizer-ai-assistant/tournament-status-action';
import type { McpCaller, McpToolDeps } from '../mcp-server';
import {
  DRAFT_ANNOTATIONS,
  draftGate,
  saveDraft,
  TOURNAMENT_DRAFT_NEXT,
  type DraftAnswer,
} from './draft-gate';
import { answer, isRefusal, slug, type McpRefusal } from './mcp-answer';
import { noTournamentRefusal, readableTournamentIn } from './readable-event';
import { registerTournamentSettingsDraft } from './tournament-settings-draft';

/** The statuses a person may ask Claude for; only `published` and `draft` are drafted. */
const ASKED_STATUSES = ['published', 'draft', 'running', 'completed', 'archived'] as const;

export interface DraftTournamentStatusArgs {
  event: string;
  tournament: string;
  status: (typeof ASKED_STATUSES)[number];
}

/**
 * `draft_tournament_status`: publish a Tournament, or put it back to draft (the switch's rule,
 * ruling 1058). Starting, completing and archiving stay in MyClash.
 */
export async function draftTournamentStatus(
  args: DraftTournamentStatusArgs,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<DraftAnswer | McpRefusal> {
  const gate = await draftGate(args.event, caller, deps);
  if (isRefusal(gate)) return gate;
  const { status } = args;
  if (status !== 'published' && status !== 'draft') {
    return {
      refusal:
        'Claude only publishes a Tournament or puts it back to draft. Starting, completing or ' +
        'archiving a Tournament: do that in MyClash.',
    };
  }
  const found = await readableTournamentIn(gate.event, args.tournament, caller, deps);
  if (isRefusal(found)) return found;
  const db = deps.supabase.service;
  const now = await readTournamentNow(db, gate.event.id, found.tournamentId);
  // Deleted between the two reads: the same refusal as a Tournament the Event never had.
  if (!now) return noTournamentRefusal(args.tournament, gate.event);
  if (now.status === status) {
    return { refusal: `${plainText(now.name) ?? 'This Tournament'} is already ${status}.` };
  }
  const action = tournamentStatusAction(now, status, await eventIsPublic(db, gate.event.id));
  const faults = rowActionFaults(action);
  if (faults.length > 0) return { refusal: `${faults.join('; ')}.` };
  return saveDraft(gate, [action], caller, deps);
}

export interface DraftTournamentDeleteArgs {
  event: string;
  tournament: string;
}

/**
 * `draft_tournament_delete`: delete a Tournament, as one draft that holds what goes with it. One
 * the Delete button refuses is refused here, before any draft, in the words Apply would use.
 */
export async function draftTournamentDelete(
  args: DraftTournamentDeleteArgs,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<DraftAnswer | McpRefusal> {
  const gate = await draftGate(args.event, caller, deps);
  if (isRefusal(gate)) return gate;
  const found = await readableTournamentIn(gate.event, args.tournament, caller, deps);
  if (isRefusal(found)) return found;
  const db = deps.supabase.service;
  const now = await readTournamentNow(db, gate.event.id, found.tournamentId);
  // Deleted between the two reads: the same refusal as a Tournament the Event never had.
  if (!now) return noTournamentRefusal(args.tournament, gate.event);
  const rule = await tournamentDeleteRefusal(db, now);
  if (rule) return { refusal: TOURNAMENT_DELETE_REFUSALS[rule].message };
  const action = deleteTournamentAction(now, await tournamentReach(db, now.id));
  const faults = rowActionFaults(action);
  if (faults.length > 0) return { refusal: `${faults.join('; ')}.` };
  return saveDraft(gate, [action], caller, deps);
}

export function registerTournamentDrafts(
  server: McpServer,
  caller: McpCaller,
  deps: McpToolDeps,
): void {
  server.registerTool(
    'draft_tournament_status',
    {
      description:
        'Draft publishing a Tournament (`status`: published), or putting a published one back ' +
        "to draft (`status`: draft); `event` is the Event's web address and `tournament` the " +
        "Tournament's (from event_info). A draft Tournament is hidden: nobody sees it or can " +
        'register. Starting, completing and archiving a Tournament are done in MyClash: this ' +
        "tool refuses them. When the draft publishes, say the Tournament shows on the Event's " +
        'public page; when `eventPublic` is false, say it shows there once the Event is ' +
        'published (draft_event_status). When it puts the Tournament back to draft, say it ' +
        'leaves the public page.' +
        TOURNAMENT_DRAFT_NEXT,
      inputSchema: {
        event: slug,
        tournament: slug,
        status: z.enum(ASKED_STATUSES),
      },
      annotations: DRAFT_ANNOTATIONS,
    },
    (input) => answer('draft_tournament_status', () => draftTournamentStatus(input, caller, deps)),
  );
  server.registerTool(
    'draft_tournament_delete',
    {
      description:
        "Draft the delete of a Tournament: `event` is the Event's web address and `tournament` " +
        "the Tournament's (from event_info). A Tournament that has started, ended or been " +
        'archived, or where a bout has started, is never deleted: the answer refuses it. The ' +
        'draft counts what goes with the Tournament: its registrations (the waiting list too), ' +
        'its teams and its bouts. Tell the person each count that is not 0.' +
        TOURNAMENT_DRAFT_NEXT,
      inputSchema: { event: slug, tournament: slug },
      annotations: DRAFT_ANNOTATIONS,
    },
    (input) => answer('draft_tournament_delete', () => draftTournamentDelete(input, caller, deps)),
  );
  registerTournamentSettingsDraft(server, caller, deps);
}
