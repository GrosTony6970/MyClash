/**
 * draft-gate.ts — what every draft tool asks before it saves, and how it answers (MCP slice 4b,
 * calls R, X; ruling 1045). Marie asks Claude for 4 Pools; the tool saves ONE draft and answers
 * it in words with a sealed `confirmation`. Claude shows the words and asks her. Her "yes" is
 * `apply_draft`, her "no" `reject_draft` (`apply-draft.ts`); nothing in the Event changes before.
 *
 * The order: maintenance, before any read; the Event by slug, through the public Event gate; an
 * org admin or owner, the bar of the drafts and of Apply (call R); an Event that is over. Each
 * tool then refuses what Apply would refuse (call X) and calls `saveDraft`.
 *
 * The races it accepts: the gate and `createDraftFromAction` each ask the admin bar. An admin
 * removed between the two gets the generic failure, not the admin refusal. And a draft can go
 * stale between its save and Apply: the slug is taken, Pools are made, the weapon is retired
 * from the catalogue, the schedule board fills a piste the draft places a bout on, the
 * registrations a bracket without `qualifyCount` counts at Apply change. Apply asks each again;
 * a busy piste refuses before any bout moves and the draft stays ready, the others mark it
 * failed, closed for good (ruling 997).
 */
import type { ReadableDraftAction } from '@myclash/types';
import { ForbiddenException } from '@nestjs/common';
import { isOver } from '../../../common/live-status';
import type { McpCaller, McpToolDeps } from '../mcp-server';
import { appName } from './connector-app-name';
import { isRefusal, type McpRefusal } from './mcp-answer';
import { noEventRefusal, readableEventBySlug, type McpEvent } from './readable-event';
import { maintenanceRefusal, uncheckedFightersWords } from './referee-write-gate';
import { sealConfirmation } from './write-confirmation';

/** The Event a draft is made at, and its organisation's id for checks. */
export interface DraftGate {
  event: McpEvent;
  orgId: string;
}

/** What a draft tool answers: the draft by name, its status, and the confirmation of it. */
export interface DraftAnswer {
  draft: ReadableDraftAction[];
  status: string;
  /** For `apply_draft` or `reject_draft`: this draft as shown, for this person and app. */
  confirmation: string;
  expiresAt: string;
  /**
   * A draft of a team Tournament's Pools or bracket (Call 25): the teams that break a team rule or
   * miss data, `[]` when the Tournament holds rules and every team meets them, null when MyClash
   * could not check them. Absent for a Tournament with no team rule (Call 44). It blocks nothing.
   */
  teamsBreakingRules?: string[] | null;
  /**
   * A draft that puts a referee on a Pool with a team MyClash cannot fully check (ruling 1126; ADR-016):
   * the referee screens' notice, in words. It blocks nothing. Absent on any other draft.
   */
  notice?: string;
  /**
   * What Claude tells the person beside the draft: what a Pools draft of a format of several pool rounds
   * leaves to the organiser, or what MyClash does with the referees after a draw of a later round.
   */
  note?: string;
}

/** What the Pools and bracket tools add to a team Tournament's answer (Call 25). */
export const TEAM_RULES_NEXT =
  ' For a team Tournament the answer adds `teamsBreakingRules`: the teams that break a team rule ' +
  'or miss data (null: MyClash could not check them; absent: the Tournament has no team rule). ' +
  'Name them to the person; they block nothing. tournament_teams says which rule, and draft_teams ' +
  'changes a team or accepts it.';

/**
 * The draft tools write a draft row and nothing in the Event (call Z); `draft_event` writes
 * nothing at all. None is a read: read-only mode hides them with the apply they lead to.
 */
export const DRAFT_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
};

/** What a draft changes, and what Claude does next: the start of `DRAFT_NEXT`. */
const DRAFT_ASK =
  ' Changes nothing in the Event: it saves a draft and answers what it does, in words, with a ' +
  '`confirmation` (ten minutes, same person and app). Tell the person what the draft does and ask ' +
  'them. On yes, call apply_draft with the `confirmation`; on no, reject_draft; never either ' +
  'without their answer.';
const FOR_ADMINS = " For the organisation's admins.";

/** The end of every draft tool's description: what it changes, and what Claude does next. */
export const DRAFT_NEXT = `${DRAFT_ASK} A new draft of the same kind replaces this one.${FOR_ADMINS}`;

const REPLACED_PER_TOURNAMENT =
  ' A new draft of the same kind for the same Tournament replaces this one; one for another Tournament ' +
  `does not.${FOR_ADMINS}`;

/** `DRAFT_NEXT` of a Tournament's own drafts, which supersede per Tournament (review M4). */
export const TOURNAMENT_DRAFT_NEXT = `${DRAFT_ASK}${REPLACED_PER_TOURNAMENT}`;

/** The end of a Tournament's draft whose description says at its START to ask, and what a yes calls. */
export const TOURNAMENT_DRAFT_END =
  ' The `confirmation` is good for ten minutes, for the same person and app.' +
  REPLACED_PER_TOURNAMENT;

/** The notice of a draft whose Pool holds a team MyClash cannot fully check: a person's is a swap's. */
const UNCHECKED_NOTICE =
  `${uncheckedFightersWords()}. If a referee fights for one of them, MyClash cannot see it. This notice ` +
  'blocks nothing.';

/** The Event's organisation, for the admin bar. */
async function eventOrganisation(deps: McpToolDeps, eventId: string): Promise<string> {
  const { data, error } = await deps.supabase.service
    .from('events')
    .select('organization_id')
    .eq('id', eventId)
    .maybeSingle();
  if (error) throw new Error(`event organisation read failed: ${error.message}`);
  const orgId = (data as { organization_id?: string | null } | null)?.organization_id;
  if (!orgId) throw new Error('event organisation read failed: no organisation');
  return orgId;
}

/**
 * The Event's organisation, when the caller is an admin of it; else the refusal, `doing` in its words.
 * The bar of every draft, and of the referee list they are made from.
 */
export async function adminOrganisation(
  event: McpEvent,
  caller: McpCaller,
  deps: McpToolDeps,
  doing = 'make drafts at',
): Promise<{ orgId: string } | McpRefusal> {
  const orgId = await eventOrganisation(deps, event.id);
  try {
    await deps.orgs.assertOrgRole(orgId, caller.userId, 'admin');
  } catch (refused) {
    if (!(refused instanceof ForbiddenException)) throw refused;
    return { refusal: `Only the organisation's admins can ${doing} ${event.name}.` };
  }
  return { orgId };
}

/** Maintenance, the Event, the admin bar and an Event that is over, in that order. */
export async function draftGate(
  eventSlug: string,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<DraftGate | McpRefusal> {
  const maintenance = await maintenanceRefusal(deps);
  if (maintenance) return maintenance;
  const event = await readableEventBySlug(eventSlug, caller, deps);
  if (!event) return noEventRefusal(eventSlug);
  const admin = await adminOrganisation(event, caller, deps);
  if (isRefusal(admin)) return admin;
  if (isOver(event.status)) {
    return { refusal: `${event.name} is over: nothing there can change now.` };
  }
  return { event, orgId: admin.orgId };
}

/**
 * The save: ONE draft of `actions`, from Claude (`source: 'mcp'`), its audit row naming the app,
 * and its confirmation, sealing the draft as it was saved (`updatedAt`). A draft the shape check
 * marks `failed` answers its errors as a refusal, with no confirmation.
 */
export async function saveDraft(
  gate: DraftGate,
  actions: Array<Record<string, unknown>>,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<DraftAnswer | McpRefusal> {
  // Before the save: a draft that cannot be confirmed would be saved and never answered.
  if (!deps.confirmKey) throw new Error('no confirmation key: SUPABASE_JWT_SECRET is unset');
  const clientName = await appName(deps, caller.clientId);
  const draft = await deps.assistant.createDraftFromAction(gate.event.id, caller.userId, actions, {
    source: 'mcp',
    auditExtra: { via: 'mcp', clientId: caller.clientId, clientName },
  });
  if (draft.status === 'failed') {
    const errors = (draft.validationState as { errors?: unknown }).errors;
    const words = Array.isArray(errors) ? errors.filter((e) => typeof e === 'string') : [];
    return { refusal: `MyClash cannot use this draft: ${words.join('; ')}.` };
  }
  const { token, expiresAt } = sealConfirmation(
    deps.confirmKey,
    {
      kind: 'draft',
      sub: caller.userId,
      cid: caller.clientId,
      draftId: String(draft.id),
      eventId: gate.event.id,
      updatedAt: String(draft.updatedAt),
    },
    Date.now(),
  );
  return {
    draft: draft.readable,
    status: draft.status,
    confirmation: token,
    expiresAt,
    ...(draft.teamsBreakingRules === undefined
      ? {}
      : { teamsBreakingRules: draft.teamsBreakingRules }),
    ...(draft.uncheckedFighters ? { notice: UNCHECKED_NOTICE } : {}),
  };
}
