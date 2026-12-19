/**
 * draft-event.ts — `draft_event`: Claude creates an Event after the person's "yes" (slice S3,
 * rulings 1049, 1052). A draft belongs to an Event, and there is none yet: so the tool saves
 * nothing. It checks what the create would refuse and answers the Event in words with an `'event'`
 * confirmation that carries the create's fields, sealed. The "yes" is `apply_draft`
 * (`create-drafted-event.ts`), the "no" `reject_draft`.
 *
 * The order: maintenance, before any read; the clubs where the person is an admin or owner (the
 * bar of every Claude change, call R) and the one the Event goes to; the web address (the name's,
 * when none is given: `eventSlugFromName`); the create's own schema (`createEventSchema`); the
 * dates' order; the address free in all of MyClash (`eventSlugTaken`, ruling 1052).
 *
 * Two clubs of the person may fold to the same name: then the name picks neither, and the tool asks
 * "Which club?" with their web addresses. The city takes 100 characters through Claude, not the
 * create's 500 (`CHAT_CITY_MAX`): the sealed confirmation's cap is 4096 bytes, and in its JSON one
 * character can take six. Do not raise it back to 500.
 */
import { DEFAULT_EVENT_TIMEZONE } from '@myclash/time';
import {
  DEFAULT_EVENT_KIND,
  EVENT_KINDS,
  eventSlugFromName,
  rolesAtLeast,
  type EventKind,
} from '@myclash/types';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { databaseFailed } from '../../../common/database-failed';
import { fold } from '../../../common/fold';
import { END_BEFORE_START } from '../../events/date-window';
import { createEventSchema } from '../../events/dto/events.dto';
import { eventSlugTaken, eventSlugTakenRefusal } from '../../events/event-slug-free';
import type { McpCaller, McpToolDeps } from '../mcp-server';
import { DRAFT_ANNOTATIONS } from './draft-gate';
import { answer, isRefusal, type McpRefusal } from './mcp-answer';
import { maintenanceRefusal } from './referee-write-gate';
import { sealConfirmation, type EventConfirmation } from './write-confirmation';

export interface DraftEventArgs {
  /** The club, by name or web address; needed when the person is an admin of several. */
  club?: string;
  name: string;
  slug?: string;
  startDate: string;
  endDate: string;
  city?: string;
  country?: string;
  timezone?: string;
  kind?: EventKind;
}

/** The Event as `draft_event` shows it and `apply_draft` answers it: words, no id. */
export interface EventWords {
  name: string;
  slug: string;
  startDate: string;
  endDate: string;
  city: string | null;
  country: string | null;
  timezone: string;
  kind: string;
  status: string;
}

export interface DraftEventAnswer {
  event: EventWords & { club: string };
  confirmation: string;
  expiresAt: string;
}

interface Club {
  id: string;
  name: string;
  slug: string;
}

/** The clubs where the person is an admin or owner, by name. */
async function adminClubs(deps: McpToolDeps, userId: string): Promise<Club[]> {
  const { data, error } = await deps.supabase.service
    .from('organization_members')
    .select('organization_id, organizations(name, slug)')
    .eq('user_id', userId)
    .in('role', rolesAtLeast('admin'));
  if (error) throw databaseFailed('the read of organization_members', error);
  type Row = { organization_id: string; organizations: { name: string; slug: string } | null };
  // A to-one embed is one object; the generated types say a list.
  return ((data ?? []) as unknown as Row[]).flatMap((row) =>
    row.organizations
      ? [{ id: row.organization_id, name: row.organizations.name, slug: row.organizations.slug }]
      : [],
  );
}

/** The club the Event goes to: the only one, or the one named (by address, or name folded). */
function pickClub(clubs: Club[], named: string | undefined): Club | McpRefusal {
  if (clubs.length === 0) {
    return { refusal: "Only a club's admins can create an Event, and you are an admin of none." };
  }
  const names = clubs.map((club) => club.name).join(', ');
  if (named === undefined) {
    return clubs.length === 1
      ? clubs[0]!
      : { refusal: `Which club? You are an admin of ${names}.` };
  }
  const bySlug = clubs.find((club) => club.slug === named.trim());
  if (bySlug) return bySlug;
  const wanted = fold(named.trim());
  const found = clubs.filter((club) => fold(club.name) === wanted);
  if (found.length > 1) {
    const same = found.map((club) => `${club.name} (${club.slug})`).join(', ');
    return {
      refusal: `Which club? Several of yours have that name: ${same}. Give its web address.`,
    };
  }
  return found[0] ?? { refusal: `You are not an admin of a club "${named}". Yours: ${names}.` };
}

type CreateFields = z.output<typeof createEventSchema>;

/** The create's fields through its own schema; a refusal names the field and the rule. */
function createFields(args: DraftEventArgs, slug: string): CreateFields | McpRefusal {
  const parsed = createEventSchema.safeParse({
    name: args.name,
    slug,
    startDate: args.startDate,
    endDate: args.endDate,
    ...(args.city === undefined ? {} : { city: args.city }),
    ...(args.country === undefined ? {} : { country: args.country }),
    ...(args.timezone === undefined ? {} : { timezone: args.timezone }),
    ...(args.kind === undefined ? {} : { eventKind: args.kind }),
  });
  if (parsed.success) return parsed.data;
  const words = parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
  return { refusal: `MyClash cannot create this Event: ${words.join('; ')}.` };
}

/** What the confirmation seals: every field resolved, so the create gets what was shown. */
function sealedEvent(
  fields: CreateFields,
  club: Club,
  caller: McpCaller,
): Omit<EventConfirmation, 'v' | 'exp'> {
  return {
    kind: 'event',
    sub: caller.userId,
    cid: caller.clientId,
    orgId: club.id,
    name: fields.name,
    slug: fields.slug,
    startDate: fields.startDate,
    endDate: fields.endDate,
    city: fields.city ?? null,
    country: fields.country ?? null,
    timezone: fields.timezone ?? DEFAULT_EVENT_TIMEZONE,
    eventKind: fields.eventKind ?? DEFAULT_EVENT_KIND,
  };
}

/** `draft_event`: the Event to create, in words, and its confirmation. Saves nothing. */
export async function draftEvent(
  args: DraftEventArgs,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<DraftEventAnswer | McpRefusal> {
  const maintenance = await maintenanceRefusal(deps);
  if (maintenance) return maintenance;
  if (!deps.confirmKey) throw new Error('no confirmation key: SUPABASE_JWT_SECRET is unset');
  const club = pickClub(await adminClubs(deps, caller.userId), args.club);
  if (isRefusal(club)) return club;
  const slug = args.slug ?? eventSlugFromName(args.name);
  if (slug.length < 2) {
    return { refusal: 'MyClash cannot make a web address from this name: give one (`slug`).' };
  }
  const fields = createFields(args, slug);
  if (isRefusal(fields)) return fields;
  if (fields.endDate < fields.startDate) return { refusal: `${END_BEFORE_START}.` };
  const db = deps.supabase.service;
  if (await eventSlugTaken(db, slug)) {
    const taken = await eventSlugTakenRefusal(db, slug, club.id);
    return { refusal: String((taken.getResponse() as { message: unknown }).message) };
  }
  const sealed = sealedEvent(fields, club, caller);
  const { token, expiresAt } = sealConfirmation(deps.confirmKey, sealed, Date.now());
  return {
    event: { ...eventWordsOf(sealed, 'draft'), club: club.name },
    confirmation: token,
    expiresAt,
  };
}

/** The Event in words, from what the confirmation seals. */
function eventWordsOf(event: Omit<EventConfirmation, 'v' | 'exp'>, status: string): EventWords {
  const { name, slug, startDate, endDate, city, country, timezone, eventKind } = event;
  return { name, slug, startDate, endDate, city, country, timezone, kind: eventKind, status };
}

/**
 * The longest city Claude may give. The create takes 500 characters, but the confirmation carries
 * the city in JSON, where one character can take six bytes (`\u0001`): 500 of them, beside a
 * name of 200 such characters, would pass the confirmation's cap (`confirmation`, 4096). No real
 * city is near 100 characters; a longer one is typed in MyClash.
 */
export const CHAT_CITY_MAX = 100;

const draftEventInput = {
  club: z.string().min(1).max(200).optional(),
  name: z.string().trim().pipe(createEventSchema.shape.name),
  slug: createEventSchema.shape.slug.optional(),
  startDate: createEventSchema.shape.startDate,
  endDate: createEventSchema.shape.endDate,
  city: z.string().trim().min(1).max(CHAT_CITY_MAX).optional(),
  country: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .optional(),
  timezone: z.string().min(1).max(64).optional(),
  kind: z.enum(EVENT_KINDS).optional(),
};

export function registerDraftEvent(server: McpServer, caller: McpCaller, deps: McpToolDeps): void {
  server.registerTool(
    'draft_event',
    {
      description:
        'Draft a new Event in one of your clubs: its `name`, `startDate` and `endDate` ' +
        '(YYYY-MM-DD), and optionally `city`, `country` (two capital letters, e.g. FR), ' +
        `\`timezone\` (an IANA name; default ${DEFAULT_EVENT_TIMEZONE}) and \`kind\` (standard, club: unrated, or ` +
        'test: hidden and unrated; default standard). `slug` is its web address (lowercase ' +
        'letters, digits and hyphens, unique in all of MyClash); none: made from the name. ' +
        '`club`, by name or web address, is needed when you are an admin of several clubs. ' +
        'Saves nothing: it answers the Event in words (`event`), with a `confirmation` (good ' +
        'for ten minutes, for the same person and app). Tell the person what will be created ' +
        'and ask them. On yes, call apply_draft with the `confirmation`: it creates the Event as ' +
        'a draft, not public yet. On no, call reject_draft with it. Never call either without ' +
        "their answer. For the club's admins.",
      inputSchema: draftEventInput,
      annotations: DRAFT_ANNOTATIONS,
    },
    (input) => answer('draft_event', () => draftEvent(input, caller, deps)),
  );
}
