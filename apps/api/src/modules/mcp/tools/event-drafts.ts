/**
 * event-drafts.ts — Claude's drafts of an Event's own settings (slice S3; rulings 1049, 1050).
 * Marie tells Claude "move the Lyon Open to the 20th, and make it a club Event". The tool saves
 * ONE draft, the settings it changes each with its value now, and answers it in words with a
 * confirmation (`saveDraft`); her "yes" is `apply_draft`, which writes through the Event's own
 * editor, and only when the Event still holds what she was shown (the engine's
 * `event-actions.ts`, review M1-M3).
 *
 * The order: the draft gate (maintenance first; the Event by its web address through the public
 * Event gate; an admin or owner of its club; an Event that is over refuses); the Event's settings
 * as they are now; the settings asked, through the Event edit's own schema; what the engine's
 * check refuses (the dates' order against the end or start kept); then the save.
 */
import { EVENT_KINDS, PHOTO_MODES, type EventKind, type PhotoMode } from '@myclash/types';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { createEventSchema } from '../../events/dto/events.dto';
import {
  eventActionFaults,
  eventActionMisfit,
  eventSettingsAction,
  eventSettingsSchema,
  readEventNow,
} from '../../organizer-ai-assistant/event-actions';
import type { McpCaller, McpToolDeps } from '../mcp-server';
import {
  DRAFT_ANNOTATIONS,
  DRAFT_NEXT,
  draftGate,
  saveDraft,
  type DraftAnswer,
} from './draft-gate';
import { answer, isRefusal, slug, type McpRefusal } from './mcp-answer';

export interface DraftEventSettingsArgs {
  event: string;
  name?: string;
  startDate?: string;
  endDate?: string;
  /** null clears it. */
  city?: string | null;
  /** null clears it. */
  country?: string | null;
  timezone?: string;
  kind?: EventKind;
  photoMode?: PhotoMode;
}

/** The settings asked, through the Event edit's own schema; a refusal names the field and rule. */
function askedSettings(args: DraftEventSettingsArgs) {
  const { name, startDate, endDate, city, country, timezone, kind, photoMode } = args;
  const fields = { name, startDate, endDate, city, country, timezone, eventKind: kind, photoMode };
  const asked = Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  );
  const parsed = eventSettingsSchema.safeParse(asked);
  if (parsed.success) return parsed.data;
  const words = parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
  return { refusal: `MyClash cannot change these settings: ${words.join('; ')}.` };
}

/** `draft_event_settings`: the Event's settings to change, as one draft. */
export async function draftEventSettings(
  args: DraftEventSettingsArgs,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<DraftAnswer | McpRefusal> {
  const gate = await draftGate(args.event, caller, deps);
  if (isRefusal(gate)) return gate;
  const asked = askedSettings(args);
  if (isRefusal(asked)) return asked;
  const now = await readEventNow(deps.supabase.service, gate.event.id);
  const action = eventSettingsAction(now, asked);
  if (!action) {
    return { refusal: `${gate.event.name} already has these settings: nothing to change.` };
  }
  // What Apply would refuse, asked of the same owner: the draft check, then the Event as it is
  // (a new start past the end it keeps). Built from the Event now, the action is as shown.
  const faults = eventActionFaults(action);
  const misfit = eventActionMisfit(now, action);
  const words = faults.length > 0 ? faults : misfit && 'rule' in misfit ? [misfit.rule] : [];
  if (words.length > 0) {
    return { refusal: `MyClash cannot change these settings: ${words.join('; ')}.` };
  }
  return saveDraft(gate, [action], caller, deps);
}

const draftEventSettingsInput = {
  event: slug,
  name: z.string().trim().pipe(createEventSchema.shape.name).optional(),
  startDate: createEventSchema.shape.startDate.optional(),
  endDate: createEventSchema.shape.endDate.optional(),
  city: z.string().trim().min(1).max(500).nullable().optional(),
  country: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .nullable()
    .optional(),
  timezone: z.string().min(1).max(64).optional(),
  kind: z.enum(EVENT_KINDS).optional(),
  photoMode: z.enum(PHOTO_MODES).optional(),
};

export function registerEventDrafts(server: McpServer, caller: McpCaller, deps: McpToolDeps): void {
  server.registerTool(
    'draft_event_settings',
    {
      description:
        "Draft a change of an Event's settings (`event` is its web address): any of `name`, " +
        '`startDate` and `endDate` (YYYY-MM-DD), `city` and `country` (two capital letters, ' +
        'e.g. FR; null clears either), `timezone` (an IANA name), `kind` (standard, club: ' +
        'unrated, or test: hidden and unrated) and `photoMode` (off, live, or approve: each ' +
        "photo approved first). Give only what changes. Never the Event's status, web " +
        'address, logo or AI budget: those are changed in MyClash. ' +
        'The answer names each setting as it is and as it will be; when the kind goes between ' +
        'rated and unrated (`recomputesLeagues`), say the league rankings will be recomputed.' +
        DRAFT_NEXT,
      inputSchema: draftEventSettingsInput,
      annotations: DRAFT_ANNOTATIONS,
    },
    (input) => answer('draft_event_settings', () => draftEventSettings(input, caller, deps)),
  );
}
