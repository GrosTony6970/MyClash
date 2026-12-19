/**
 * create-drafted-event.ts — `apply_draft` with an `'event'` confirmation: the person said yes to
 * the Event `draft_event` showed, and MyClash creates it as the new-Event form does (ruling 1049).
 * `apply-draft.ts` opens the token, maintenance first; this is what follows.
 *
 * The app's name is read before the write window. Then one create per web address at a time
 * (`runOnePerEvent`, keyed by the address with a prefix no Event id has), so two yeses to one
 * confirmation make one Event: the second finds the address taken. `createEvent` asks the admin
 * bar again, the address free in all of MyClash (ruling 1052) and the dates' order. One audit row
 * names the app; a failed audit write is logged, and the Event is still answered as created.
 *
 * A taken address answers "Already created" only for this same create: the Event at that address
 * is of the same club, made by this person, with the same name and dates. Anything else (another
 * club's Event, or one made in between by someone else) is the address refusal with its
 * suggestion, which names no other Event.
 *
 * Two races are accepted, and named here so nobody takes them for bugs:
 * - An `'event'` confirmation is not single-use. If the new Event moves to another web address, or
 *   is deleted, within the confirmation's ten minutes, a second apply with the same token finds
 *   the address free and creates a second Event.
 * - An Event renamed or re-dated between the yes and a replay is no longer "the same create": the
 *   replay reads "address taken" about the person's own Event.
 */
import { BadRequestException, ConflictException, ForbiddenException, Logger } from '@nestjs/common';
import { insertAuditLog } from '../../../common/audit-log';
import { databaseFailed } from '../../../common/database-failed';
import { databaseReason } from '../../../common/log-reason';
import { containsUuidShape } from '../../../common/uuid-shape';
import { EVENT_SLUG_TAKEN } from '../../events/event-slug-free';
import type { McpCaller, McpToolDeps } from '../mcp-server';
import { appName } from './connector-app-name';
import type { EventWords } from './draft-event';
import type { McpRefusal } from './mcp-answer';
import { runOnePerEvent } from './one-write-per-event';
import type { EventConfirmation } from './write-confirmation';

const logger = new Logger('CreateDraftedEvent');

export interface CreatedEventAnswer {
  result: 'Created' | 'Already created';
  event: EventWords;
}

/** The columns the answer words, and the ones that tell this create from another. */
const EVENT_SELECT =
  'name, slug, start_date, end_date, city, country, timezone, event_kind, status, ' +
  'organization_id, created_by_user_id';

type EventRow = Record<string, unknown>;

function wordsOf(row: EventRow): EventWords {
  const text = (key: string) => (row[key] == null ? null : String(row[key]));
  return {
    name: String(row['name']),
    slug: String(row['slug']),
    startDate: String(row['start_date']),
    endDate: String(row['end_date']),
    city: text('city'),
    country: text('country'),
    timezone: String(row['timezone']),
    kind: String(row['event_kind']),
    status: String(row['status']),
  };
}

/** The Event at the address, when it is this same create: same club, person, name and dates. */
async function sameCreate(
  token: EventConfirmation,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<EventRow | null> {
  const { data, error } = await deps.supabase.service
    .from('events')
    .select(EVENT_SELECT)
    .eq('slug', token.slug)
    .maybeSingle();
  if (error) throw databaseFailed('the read of events', error);
  const row = data as EventRow | null;
  const same =
    row !== null &&
    row['organization_id'] === token.orgId &&
    row['created_by_user_id'] === caller.userId &&
    row['name'] === token.name &&
    row['start_date'] === token.startDate &&
    row['end_date'] === token.endDate;
  return same ? row : null;
}

/** A refused create, in words, or null: the caller then throws, and the person gets the failure. */
async function createRefusal(
  error: unknown,
  token: EventConfirmation,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<CreatedEventAnswer | McpRefusal | null> {
  if (error instanceof ForbiddenException) {
    return { refusal: "Only the club's admins can create an Event there, and you are not one." };
  }
  if (error instanceof ConflictException) {
    const body = error.getResponse() as { code?: unknown; message?: unknown };
    if (body.code !== EVENT_SLUG_TAKEN) return null;
    const row = await sameCreate(token, caller, deps);
    return row
      ? { result: 'Already created', event: wordsOf(row) }
      : { refusal: String(body.message) };
  }
  if (error instanceof BadRequestException && !containsUuidShape(error.message)) {
    const end = error.message.endsWith('.') ? '' : '.';
    return { refusal: `MyClash cannot create this Event: ${error.message}${end}` };
  }
  return null;
}

/** The create's audit row, naming the app. A failed write is logged, never the answer. */
async function auditCreate(
  row: EventRow & { id?: unknown },
  caller: McpCaller,
  clientName: string | null,
  deps: McpToolDeps,
): Promise<void> {
  try {
    const { error } = await insertAuditLog(deps.supabase.service, {
      actorUserId: caller.userId,
      action: 'event.created',
      entityType: 'event',
      entityId: String(row.id),
      payload: { via: 'mcp', clientId: caller.clientId, clientName, slug: row['slug'] },
    });
    if (error) logger.warn(`event created, audit row not written: ${databaseReason(error)}`);
  } catch (thrown) {
    const reason = thrown instanceof Error ? thrown.message : String(thrown);
    logger.warn(`event created, audit row not written: ${reason}`);
  }
}

/** The Event `draft_event` showed, created as it was shown. */
export async function createDraftedEvent(
  token: EventConfirmation,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<CreatedEventAnswer | McpRefusal> {
  const clientName = await appName(deps, caller.clientId);
  return runOnePerEvent(`event-slug:${token.slug}`, async () => {
    let row: EventRow & { id?: unknown };
    try {
      row = await deps.events.createEvent(
        token.orgId,
        {
          name: token.name,
          slug: token.slug,
          startDate: token.startDate,
          endDate: token.endDate,
          city: token.city,
          country: token.country,
          timezone: token.timezone,
          eventKind: token.eventKind,
        },
        caller.userId,
      );
    } catch (error) {
      const refusal = await createRefusal(error, token, caller, deps);
      if (refusal) return refusal;
      throw error;
    }
    await auditCreate(row, caller, clientName, deps);
    return { result: 'Created' as const, event: wordsOf(row) };
  });
}
