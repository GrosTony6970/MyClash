/**
 * referee-lock-drafts.ts — `draft_referee_lock` and `draft_referee_unlock`, Claude's drafts of the lock of
 * the Event's referees (slice S8; rulings 1049, 1050, 1063.8; ADR-019). Marie says "send it to them". The
 * lock takes two steps over an assignment that breaks a rule with no exception, as the button of MyClash
 * does: the tool refuses and lists each one; only her "send anyway" gives `sendAnyway`, and the draft then
 * holds exactly those. Each tool saves ONE draft and answers it in words with a confirmation
 * (`saveDraft`); her "yes" is `apply_draft`, and nobody is told before it.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { lockAction, unlockAction } from '../../organizer-ai-assistant/referee-lock-action';
import type { McpCaller, McpToolDeps } from '../mcp-server';
import {
  DRAFT_ANNOTATIONS,
  DRAFT_NEXT,
  draftGate,
  saveDraft,
  type DraftAnswer,
} from './draft-gate';
import { answer, isRefusal, slug, type McpRefusal } from './mcp-answer';

/** `draft_referee_lock`: the referees locked and told, as one draft. */
export async function draftRefereeLock(
  { event, sendAnyway = false }: { event: string; sendAnyway?: boolean | undefined },
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<DraftAnswer | McpRefusal> {
  const gate = await draftGate(event, caller, deps);
  if (isRefusal(gate)) return gate;
  const { qualifications, refereeLock } = deps;
  const built = await lockAction(
    { db: deps.supabase.service, owners: { qualifications, refereeLock }, eventId: gate.event.id },
    { sendAnyway },
  );
  return 'refusal' in built ? built : saveDraft(gate, [built.action], caller, deps);
}

/** `draft_referee_unlock`: the referees unlocked, as one draft. */
export async function draftRefereeUnlock(
  { event }: { event: string },
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<DraftAnswer | McpRefusal> {
  const gate = await draftGate(event, caller, deps);
  if (isRefusal(gate)) return gate;
  const { qualifications, refereeLock } = deps;
  const owners = { qualifications, refereeLock };
  const built = await unlockAction({ owners, eventId: gate.event.id });
  return 'refusal' in built ? built : saveDraft(gate, [built.action], caller, deps);
}

const DRAFT_REFEREE_LOCK =
  "Draft the lock of an Event's referees: their assignments no longer change, and each referee gets a " +
  "message with theirs. `event` is the Event's web address (my_events). Tell the person how many " +
  'assignments (`duties`) of how many `referees` are locked; who gets the lock message (`told`); who gets ' +
  'none (`notTold`) and `why`: `no_account`: they have no MyClash account, so somebody must tell them; ' +
  '`not_public`: their Tournament is not published, and they are told when it is; `nothing_to_come`: ' +
  'every bout of theirs has started. `dutiesNotPublic`: how many assignments wait for a Tournament to ' +
  'be published. Somebody told before, whose assignments did not change since, gets no second lock ' +
  'message. The lock message names no time: whoever has bouts that moved by 15 minutes or more since ' +
  'they were last told also gets a message with the new time, ten minutes after the lock or sooner ' +
  'when that start is near, beside the lock message when their assignment changed too. `told` does ' +
  'not name who gets only that message: nobody knows it before the lock, so say that such a message ' +
  'can go to somebody not named. Say how many places still have nobody (`emptyPlaces`): the lock does not fill them. Somebody given ' +
  'with a `club` (null: no club) shares their name with another person: say the club. An assignment ' +
  'that breaks a rule with no exception (they fight, referee or teach at that time, or are not ' +
  'available) refuses the lock, and the refusal lists each one: tell the person every one, with its ' +
  'reason, and ask whether to change it or to send anyway. `sendAnyway`: true is their answer to that ' +
  'question: never give it before you asked it and they said yes. The draft then lists exactly those ' +
  'assignments (`impossible`), and their yes to the draft sends those and no other: when a new one ' +
  'came, or a new reason, it refuses, and you ask again. Refused: nothing to lock, or `sendAnyway` ' +
  'with no such assignment.' +
  DRAFT_NEXT;

const DRAFT_REFEREE_UNLOCK =
  "Draft the unlock of an Event's referees, so that their assignments can change again. `event` is " +
  "the Event's web address (my_events). Tell the person how many assignments (`duties`) of how many " +
  '`referees` it reopens, that nobody gets a message, and that no "your assignment starts soon" ' +
  'rings until the next lock (draft_referee_lock). That lock tells each referee who has a bout still ' +
  'to come, an account and a published Tournament: with the lock message, which names no time, when ' +
  'the assignment is new, holds other bouts than at their last lock message, or that message is more ' +
  'than a day old; and, whether that one goes or not, with a message giving the new time when its ' +
  'bouts moved by 15 minutes or more since they were last told, ten minutes after the lock or sooner ' +
  'when that start is near; that one can go to somebody the lock message does not name. Each ' +
  '"starts soon" is set again at that lock by its own rule: one that rang for the same start does ' +
  'not ring again, and one due with that message gives way to it when it reached the referee. ' +
  'Refused when the referees are not locked.' +
  DRAFT_NEXT;

export function registerRefereeLockDrafts(
  server: McpServer,
  caller: McpCaller,
  deps: McpToolDeps,
): void {
  server.registerTool(
    'draft_referee_lock',
    {
      description: DRAFT_REFEREE_LOCK,
      inputSchema: { event: slug, sendAnyway: z.boolean().optional() },
      annotations: DRAFT_ANNOTATIONS,
    },
    (input) => answer('draft_referee_lock', () => draftRefereeLock(input, caller, deps)),
  );
  server.registerTool(
    'draft_referee_unlock',
    {
      description: DRAFT_REFEREE_UNLOCK,
      inputSchema: { event: slug },
      annotations: DRAFT_ANNOTATIONS,
    },
    (input) => answer('draft_referee_unlock', () => draftRefereeUnlock(input, caller, deps)),
  );
}
