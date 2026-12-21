/**
 * apply-draft.ts — `apply_draft` and `reject_draft`, the person's "yes" and "no" to a draft a
 * draft tool showed in the chat (rulings 1045, 1045b). Each takes nothing but the sealed
 * `confirmation` the draft tool answered: the draft, its Event and the draft as it was shown.
 *
 * The order, the referee swap's (`apply-referee-assignment.ts`): maintenance first, before the
 * token is opened or anything is read; the token (bad, expired, another person's or app's, or a
 * referee swap's: one sentence); the app's name, before the write window, so no wait on the auth
 * server holds it open; then, one Claude write per Event at a time (`runOnePerEvent`), the Event
 * read again through the public Event gate (an Event over or archived refuses: Apply reads no
 * Event status), and the draft engine's own Apply or Reject, which ask the admin bar, a closed
 * draft and a draft changed since it was shown again.
 *
 * Refusals are an allow-list (design §4b). Before the claim, a 400 speaks in its own words when
 * they name no id; after it, any throw but the allowed conflicts is an Apply that stopped
 * part-way, and says so (ruling 997).
 *
 * The one exception is an Event to create (`draft_event`, ruling 1049): no draft is saved, and its
 * `'event'` confirmation carries the Event itself. After the token, Apply creates it
 * (`create-drafted-event.ts`) and Reject answers that nothing was saved.
 */
import type { DraftReport, ReadableDraftAction } from '@myclash/types';
import { PEOPLE_DRAFT_CLOSED_CODE } from '@myclash/types/people-draft-closed';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { isOver } from '../../../common/live-status';
import { containsUuidShape } from '../../../common/uuid-shape';
import { ROUND_REFUSALS } from '../../organizer-ai-assistant/pool-round-action';
import type { McpCaller, McpToolDeps } from '../mcp-server';
import { appName } from './connector-app-name';
import { createDraftedEvent, type CreatedEventAnswer } from './create-drafted-event';
import { answer, confirmation, isRefusal, logFailure, type McpRefusal } from './mcp-answer';
import { runOnePerEvent } from './one-write-per-event';
import { readableEventById, type McpEvent } from './readable-event';
import { maintenanceRefusal } from './referee-write-gate';
import {
  openConfirmation,
  type DraftConfirmation,
  type EventConfirmation,
} from './write-confirmation';

const STALE: McpRefusal = {
  refusal: 'This confirmation is not valid any more. Ask for the draft again.',
};

/**
 * The conflicts that pass in their own words, with no id, at any time, for any draft: the draft
 * engine's four (`event_changed` is an Event draft whose Event is not as shown,
 * `event-actions.ts`; `PEOPLE_DRAFT_CLOSED_CODE` a people draft MyClash closed itself), the Publish
 * button's status changed under a status draft (`event-status-switch.ts`), and a piste name the Event
 * has taken since the draft was shown (`lice_name_taken`, before the claim only, `lice-actions.ts`),
 * and a piste where a bout has been fought (`lice_has_started_bouts`, before the claim or from the
 * pistes' owner after it, `piste-bouts.ts`).
 */
const OUR_CONFLICTS = new Set([
  'draft_closed',
  PEOPLE_DRAFT_CLOSED_CODE,
  'schedule_collision',
  'event_changed',
  'event_status_changed',
  'lice_name_taken',
  'lice_has_started_bouts',
]);

/**
 * The conflicts one kind of draft says (slices S5, S6), passed only for a draft that holds
 * that kind: another kind's owner saying the same code is not ours to pass. A Tournament's Publish
 * or Unpublish whose Tournament started or ended since (`tournament_status_changed`, before the
 * claim or from the owner after it, `event-status-switch.ts`). A settings draft
 * (`tournament-settings-checks.ts`): the settings save's own refusals before the claim, and after
 * it the ones of its one update, a trigger's (`entrant-kind-refusal.ts`), a rules write landing in
 * between (`rules_changed_since_read`), an ended Tournament (`tournament_completed`); each after
 * the claim refuses before any write. A delete (`tournament-delete-action.ts`) whose Tournament
 * started or ended (`tournament_started`), or has a bout that started (`tournament_has_results`),
 * before the claim or from the owner's 403 after it. A registrations draft
 * (`registrations-add-action.ts`) whose Tournament is over, or has fewer places left than the draft
 * registers people, before the claim only: after it, one person's refusal is in the report. A removal
 * draft (`registrations-remove-action.ts`) with somebody who cannot be taken out: a bout started, a
 * forfeit, a locked referee board, before the claim only too. A pool round (`pool-round-action.ts`), in
 * its draft's own words: a round drawn since, before the claim or from its owner after it
 * (`round_already_drawn`), and one that moved under the write (`round_changed_meanwhile`); a draw also
 * whose round before is open again, whose later round is drawn, or over a bout that started. None says
 * that nothing was changed: a draw may have prepared the round before it refused. A referee list draft
 * (`referee-roster-action.ts`) with somebody to take off who cannot leave the list: they have refereed, or
 * the referees are locked; before the claim only, for after it one person's refusal is in the report. A
 * draft of a Pool's referees (`pool-crew-action.ts`): the referees locked since, or a bout or a referee of
 * the Pool that moved under its first write, which wrote nothing. A plan of auto-assign
 * (`auto-assign-action.ts`): the referees locked since, before the claim or in the write itself, which then
 * wrote nothing.
 */
const KIND_CONFLICTS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ['set_tournament_status', new Set(['tournament_status_changed'])],
  [
    'update_tournament',
    new Set([
      'tournament_started_ruleset',
      'tournament_completed',
      'format_drops_phase',
      'format_round_drawn',
      'ranking_card_settled',
      'rules_changed_since_read',
      'entrant_kind_field',
      'team_default_size_outside_rule',
      'duels_on_individual',
      'entrant_kind_settled',
      'kind_locked_by_phase',
      'format_below_rounds',
      'swiss_with_pool_rounds',
      'league_link_blocks_team',
    ]),
  ],
  ['delete_tournament', new Set(['tournament_started', 'tournament_has_results'])],
  ['register', new Set(['tournament_over', 'tournament_full'])],
  [
    'unregister',
    new Set(['registration_has_started_bouts', 'registration_in_forfeit', 'referee_board_locked']),
  ],
  ['prepare_pool_round', new Set(['round_already_drawn', 'round_changed_meanwhile'])],
  ['draw_pool_round', new Set(Object.keys(ROUND_REFUSALS))],
  ['update_referees', new Set(['referee_has_refereed', 'referee_board_locked'])],
  ['set_pool_crew', new Set(['referee_board_locked', 'referee_pool_changed'])],
  ['auto_assign_referees', new Set(['referee_board_locked'])],
]);

/**
 * An allowed conflict in its own words: one any draft passes, or one of a kind `kinds` holds (the
 * draft's actions, as shown). Some owners name their refusal `reason`, not `code` (review M1): both
 * are read. Only `message` passes, never the rest of the body.
 */
function ourConflict(error: unknown, kinds: readonly string[] = []): McpRefusal | null {
  if (!(error instanceof ConflictException)) return null;
  const body = error.getResponse() as { code?: unknown; reason?: unknown; message?: unknown };
  const code = String(body.code ?? body.reason);
  const ours = OUR_CONFLICTS.has(code) || kinds.some((kind) => KIND_CONFLICTS.get(kind)?.has(code));
  return ours ? { refusal: String(body.message) } : null;
}

/** The admin bar's 403: the drafts and their Apply and Reject are for org admins and owners. */
function adminRefusal(error: unknown, event: McpEvent): McpRefusal | null {
  if (!(error instanceof ForbiddenException)) return null;
  return { refusal: `Only the organisation's admins can apply or reject drafts at ${event.name}.` };
}

/**
 * A throw after the claim: some actions may have run, and the engine marked the draft failed,
 * closed for good (ruling 997). The person learns that, not the cause, which can name an id.
 */
const STOPPED: McpRefusal = {
  refusal:
    'Apply stopped before it finished. Part of it may have run, so this draft cannot be applied ' +
    'again. Check the Event in MyClash, then ask for a new draft.',
};

/**
 * The words of an Apply's refusal the person may read, or null: the caller then throws, and the
 * person gets the generic failure. `claimed`: the claim had landed when it was thrown (`STOPPED`).
 * `kinds`: the draft's actions as shown, none when its read failed. Before it, a 400 is mostly one
 * of the draft's own checks, but a schedule draft reaches owner code there too
 * (`assertPlacementsFit`), and an owner's words can name an id (`phases.service.ts`,
 * `registration-authz.ts`): a 400 passes only when its words hold no id.
 */
function applyRefusal(
  error: unknown,
  event: McpEvent,
  claimed: boolean,
  kinds: readonly string[],
): McpRefusal | null {
  const conflict = ourConflict(error, kinds);
  if (conflict) return conflict;
  if (claimed) {
    logFailure('apply_draft', error);
    return STOPPED;
  }
  if (error instanceof BadRequestException && !containsUuidShape(error.message)) {
    return { refusal: `MyClash cannot apply this draft: ${error.message}` };
  }
  return adminRefusal(error, event);
}

/**
 * The token, a draft's or an Event's to create (`draft_event`), or the refusal for it; maintenance
 * first, before it is opened.
 */
async function openDraftToken(
  confirmation: string,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<DraftConfirmation | EventConfirmation | McpRefusal> {
  const maintenance = await maintenanceRefusal(deps);
  if (maintenance) return maintenance;
  if (!deps.confirmKey) throw new Error('no confirmation key: SUPABASE_JWT_SECRET is unset');
  const kinds = ['draft', 'event'] as const;
  return openConfirmation(deps.confirmKey, confirmation, caller, Date.now(), kinds) ?? STALE;
}

/** Inside the per-Event lock: the Event as it is now, refused when it is gone or over. */
async function openEvent(
  token: DraftConfirmation,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<McpEvent | McpRefusal> {
  const event = await readableEventById(token.eventId, caller, deps);
  if (!event) return STALE;
  if (isOver(event.status)) {
    return { refusal: `${event.name} is over: nothing there can change now.` };
  }
  return event;
}

export interface ApplyDraftAnswer {
  result: 'Done';
  draft: ReadableDraftAction[];
  /** A people draft's, or a referee list's: who was written, skipped or not saved, by name (ruling 1061.6). */
  report?: DraftReport;
}

/** `apply_draft`: the draft as it was shown, applied as the Apply button of MyClash applies it. */
export async function applyDraft(
  confirmation: string,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<ApplyDraftAnswer | CreatedEventAnswer | McpRefusal> {
  const token = await openDraftToken(confirmation, caller, deps);
  if (isRefusal(token)) return token;
  if (token.kind === 'event') return createDraftedEvent(token, caller, deps);
  const clientName = await appName(deps, caller.clientId);
  return runOnePerEvent(token.eventId, async () => {
    const event = await openEvent(token, caller, deps);
    if (isRefusal(event)) return event;
    let claimed = false;
    let kinds: string[] = [];
    try {
      // The draft's words, read before the Apply: an Apply that wrote is never answered as failed
      // because a read after it failed.
      const shown = await deps.assistant.getDraft(event.id, token.draftId, caller.userId);
      kinds = shown.readable.map((action) => action.kind);
      const { report } = await deps.assistant.applyDraft(event.id, token.draftId, caller.userId, {
        expectedUpdatedAt: token.updatedAt,
        auditExtra: { via: 'mcp', clientId: caller.clientId, clientName },
        onClaimed: () => {
          claimed = true;
        },
      });
      return { result: 'Done' as const, draft: shown.readable, ...(report ? { report } : {}) };
    } catch (error) {
      const refusal = applyRefusal(error, event, claimed, kinds);
      if (refusal) return refusal;
      throw error;
    }
  });
}

/** `reject_draft`: the draft as it was shown, marked rejected as the Reject button marks it. */
export async function rejectDraft(
  confirmation: string,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<{ result: 'Rejected'; note?: string } | McpRefusal> {
  const token = await openDraftToken(confirmation, caller, deps);
  if (isRefusal(token)) return token;
  // An Event to create was never saved: there is nothing to mark.
  if (token.kind === 'event') {
    return { result: 'Rejected', note: 'Nothing was saved: the Event was not created.' };
  }
  const clientName = await appName(deps, caller.clientId);
  return runOnePerEvent(token.eventId, async () => {
    const event = await openEvent(token, caller, deps);
    if (isRefusal(event)) return event;
    try {
      await deps.assistant.updateDraft(
        event.id,
        token.draftId,
        caller.userId,
        { status: 'rejected' },
        {
          expectedUpdatedAt: token.updatedAt,
          auditExtra: { via: 'mcp', clientId: caller.clientId, clientName },
        },
      );
      return { result: 'Rejected' as const };
    } catch (error) {
      const refusal = ourConflict(error) ?? adminRefusal(error, event);
      if (refusal) return refusal;
      throw error;
    }
  });
}

/** How `apply_draft` tells Claude to read the `report` of a draft of a list of people. */
const REPORT_NEXT =
  'A draft of people added, registered or taken out, of the referee list, of the referees of a Pool or ' +
  'of their lock answers a `report`: tell the person how many were ' +
  '(`done`), and by name who was skipped and why, who was not saved, who found no place left ' +
  '(`noPlace`), who will not be recognised at another Event (`unmatchable`: no club, HEMA Ratings ' +
  'id or email), who was added with no Fighter profile (`withoutProfile`: they are on the Event, ' +
  'so never add them again; entering them in an individual Tournament links one), and the new ' +
  'clubs. For people taken out, `notSaved` means not taken out by this draft, and a bout of theirs ' +
  'may be deleted already: check it in MyClash. For the referee list, `done` counts the people put on ' +
  'it, changed or taken off, `already_as_asked` means that nothing was to change for them, and ' +
  '`notSaved` that their change was not saved, or only in part: they look at the Referees page. For the ' +
  'referees of a Pool, `report.crew` has the places: `set` ones stand, `notSet` ones do not. Name ' +
  'both, and offer a new draft for the ones that do not. For a lock of the referees, ' +
  '`report.lock.notTold` is how many assignments MyClash could not send to their referee: the referees are ' +
  'locked all the same; above 0, say it, and that an unlock and a new lock send those again. ' +
  'Somebody given with a `club` (null: no club) ' +
  'shares their name with another person of the Event: say the club.';

export function registerChatApplyTools(
  server: McpServer,
  caller: McpCaller,
  deps: McpToolDeps,
): void {
  server.registerTool(
    'apply_draft',
    {
      description:
        'Apply the draft a draft tool showed, exactly as it was shown, and nothing else; for ' +
        "draft_event's confirmation, create that Event, as a draft Event, not public yet. Call it " +
        'only after the person saw what the draft does and said yes. Takes nothing but the ' +
        "draft's `confirmation` (good for ten minutes, for the same person and app). It checks " +
        'everything again, and refuses when the draft changed since it was shown: then ask for ' +
        `the draft again. ${REPORT_NEXT} For the organisation's admins.`,
      inputSchema: { confirmation },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    (input) => answer('apply_draft', () => applyDraft(input.confirmation, caller, deps)),
  );
  server.registerTool(
    'reject_draft',
    {
      description:
        'Reject the draft a draft tool showed, when the person said no to it. Takes nothing but ' +
        "the draft's `confirmation`. Changes nothing in the Event: the draft is kept in its " +
        "history, marked rejected. For draft_event's confirmation, nothing was saved, and no " +
        "Event is created. For the organisation's admins.",
      inputSchema: { confirmation },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    (input) => answer('reject_draft', () => rejectDraft(input.confirmation, caller, deps)),
  );
}
