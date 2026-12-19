/**
 * event-actions.ts — the Event's own draft actions, Claude's only (slice S3; rulings 1049, 1050;
 * design §4b). Marie tells Claude "move the Lyon Open to the 20th" or "publish it". The draft
 * holds one action (`ONE_EVENT_ACTION`): `update_event` (draft type `event_settings`) or
 * `set_event_status` (`event_status`). Every check of these two kinds lives here (review M1). The
 * draft engine asks them at the save, at an edit of the draft's actions (the PATCH), before Apply's
 * claim, and again just before Apply's write; the MCP tools build their actions and ask their
 * refusals here too.
 *
 * An action stores what it changes and, beside it, the value of each such setting when it was
 * drafted (`before`, review M3): "13 Feb → 20 Feb". The history shows those stored values, so it
 * still reads after a later change of the Event. Apply refuses before it writes when the Event no
 * longer holds a stored `before`, and a status draft also when the announcement it promised changed
 * (the Event's kind, or a publish in between): 409 `event_changed`. The status rule is the Event
 * page's switch (`eventStatusToggle`, review B1): Apply refuses a status draft whose Event has
 * started or ended since it was drafted. Before the claim the draft stays open; after it, at the
 * write, any misfit is the claimed refusal (`EVENT_CHANGED_IN_APPLY`): the draft is closed failed,
 * and nothing was written, because its one action is the one refused.
 *
 * The race, named: between Apply's read of the Event and the owner's write (`updateEvent`,
 * `publishEvent`, `unpublishEvent`), another save can land. Publish and Unpublish write only from
 * the status the rule allows (`events/event-status-switch.ts`): an Event that started in between
 * refuses with 409 `event_status_changed`, and nothing is written. `updateEvent` checks the dates
 * again; the rest of the settings is the last writer's, as two organisers saving the form at once.
 */
import {
  announcesOnPublish,
  asEventKind,
  countsTowardStats,
  EVENT_KINDS,
  eventStatusToggle,
  PHOTO_MODES,
  type EventSettingsField,
  type ReadableDraftAction,
  type ReadableUnknown,
} from '@myclash/types';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed } from '../../common/database-failed';
import { containsUuidShape } from '../../common/uuid-shape';
import { END_BEFORE_START } from '../events/date-window';
import { updateEventSchema } from '../events/dto/events.dto';
import type { EventsService } from '../events/events.service';

type Action = Record<string, unknown>;

/** The Event as Apply and the tools read it: each setting a draft may change, and its status. */
export interface EventNow {
  name: string;
  start_date: string;
  end_date: string;
  city: string | null;
  country: string | null;
  timezone: string;
  event_kind: string;
  photo_mode: string | null;
  status: string;
  first_published_at: string | null;
}

export const EVENT_NOW_SELECT =
  'name, start_date, end_date, city, country, timezone, event_kind, photo_mode, status, first_published_at';

/**
 * Each setting a draft may change, and its column. Never the status (its own kind), archived,
 * the logo, the AI cap or the web address (a link people hold).
 */
const SETTING_COLUMNS = {
  name: 'name',
  startDate: 'start_date',
  endDate: 'end_date',
  city: 'city',
  country: 'country',
  timezone: 'timezone',
  eventKind: 'event_kind',
  photoMode: 'photo_mode',
} as const satisfies Record<EventSettingsField, keyof EventNow>;

export const EVENT_SETTINGS_FIELDS = Object.keys(SETTING_COLUMNS) as EventSettingsField[];

/**
 * The settings through the Event edit's own schema (one owner), strict: any other key, `status`
 * or `slug` included, refuses the draft.
 */
export const eventSettingsSchema = updateEventSchema
  .pick({
    name: true,
    startDate: true,
    endDate: true,
    city: true,
    country: true,
    timezone: true,
    eventKind: true,
    photoMode: true,
  } satisfies Record<EventSettingsField, true>)
  .strict();

/** Before Apply's claim: the draft stays open, and asking again makes one that fits. */
export const EVENT_CHANGED = 'The Event changed since this draft was shown. Ask for a new one.';

/** After the claim, at the write: the draft is closed failed, and its one action never ran. */
export const EVENT_CHANGED_IN_APPLY =
  'The Event changed while this draft was being applied; nothing was changed. Ask for a new draft.';

/** An Event draft holds one action, so an Apply refused at its write has written nothing. */
export const ONE_EVENT_ACTION = 'An Event draft holds one action';

/**
 * The Event is not as the draft was shown: `event_changed`, which the page and Claude read. The
 * piste actions (`lice-actions.ts`) refuse with it too.
 */
export const eventChanged = (message: string) =>
  new ConflictException({ code: 'event_changed', message });

/** The status rule's words (`eventStatusToggle`): what a status draft may do. */
export const EVENT_STATUS_RULE =
  'Only a draft Event can be published, and only a published one put back to draft. Starting, ' +
  'completing or archiving an Event is done in MyClash';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const isEventActionKind = (kind: unknown): kind is 'update_event' | 'set_event_status' =>
  kind === 'update_event' || kind === 'set_event_status';

/** The Event as it is now. Throws when the read fails or finds none. */
export async function readEventNow(db: SupabaseClient, eventId: string): Promise<EventNow> {
  const { data, error } = await db
    .from('events')
    .select(EVENT_NOW_SELECT)
    .eq('id', eventId)
    .maybeSingle();
  if (error) throw databaseFailed('the read of events', error);
  if (!data) throw new NotFoundException('This Event is gone.');
  return data as unknown as EventNow;
}

/** A setting's value now, as an action stores it: a string, or null for none. */
function settingNow(now: EventNow, field: EventSettingsField): string | null {
  return now[SETTING_COLUMNS[field]] ?? null;
}

/** Would publishing the Event now announce it? Its first publish, of a standard Event. */
export function announcesNow(now: EventNow): boolean {
  return announcesOnPublish(asEventKind(now.event_kind)) && now.first_published_at === null;
}

/**
 * The `update_event` action that takes the Event from `now` to `wanted`: the settings that change,
 * each with its value now. Null when nothing changes. `wanted` holds values its schema has read.
 */
export function eventSettingsAction(
  now: EventNow,
  wanted: Partial<Record<EventSettingsField, string | null>>,
): Action | null {
  const changes: Record<string, string | null> = {};
  const before: Record<string, string | null> = {};
  for (const field of EVENT_SETTINGS_FIELDS) {
    const value = wanted[field];
    if (value === undefined || value === settingNow(now, field)) continue;
    changes[field] = value;
    before[field] = settingNow(now, field);
  }
  return Object.keys(changes).length > 0 ? { kind: 'update_event', changes, before } : null;
}

/** The `set_event_status` action to `status` from the Event as it is now. */
export function eventStatusAction(now: EventNow, status: 'published' | 'draft'): Action {
  return {
    kind: 'set_event_status',
    status,
    before: now.status,
    ...(status === 'published' ? { announces: announcesNow(now) } : {}),
  };
}

function settingsFaults(action: Action): string[] {
  const { changes, before } = action;
  if (!isRecord(changes) || Object.keys(changes).length === 0) {
    return ['An Event settings draft must change at least one setting'];
  }
  const parsed = eventSettingsSchema.safeParse(changes);
  if (!parsed.success) {
    return parsed.error.issues.map((issue) =>
      issue.path.length > 0
        ? `Event setting ${issue.path.join('.')}: ${issue.message}`
        : `Event settings: ${issue.message}`,
    );
  }
  const kept =
    isRecord(before) &&
    Object.keys(before).length === Object.keys(changes).length &&
    Object.keys(changes).every(
      (field) =>
        Object.hasOwn(before, field) &&
        (before[field] === null || typeof before[field] === 'string'),
    );
  if (!kept)
    return ['An Event settings draft must hold the value each setting had when it was made'];
  const { startDate, endDate } = parsed.data;
  return startDate && endDate && endDate < startDate ? [END_BEFORE_START] : [];
}

function statusFaults(action: Action): string[] {
  const { status, before, announces } = action;
  if (status !== 'published' && status !== 'draft') {
    return ['An Event status draft publishes the Event or puts it back to draft'];
  }
  if (eventStatusToggle(before) !== status) return [EVENT_STATUS_RULE];
  if (status === 'published' && typeof announces !== 'boolean') {
    return ['An Event publish draft must say whether it announces the Event'];
  }
  return [];
}

/** What the draft check refuses in an Event action, without reading the Event (shape and rules). */
export function eventActionFaults(action: Action): string[] {
  return action['kind'] === 'update_event' ? settingsFaults(action) : statusFaults(action);
}

/**
 * Why Apply would refuse a checked Event action on the Event as it is now: `changed` (it is not as
 * shown), or a rule's words. Null: it may run.
 */
export function eventActionMisfit(
  now: EventNow,
  action: Action,
): { changed: true } | { rule: string } | null {
  if (action['kind'] === 'update_event') {
    const changes = action['changes'] as Record<string, string | null>;
    const before = action['before'] as Record<string, string | null>;
    const fields = Object.keys(changes) as EventSettingsField[];
    if (fields.some((field) => settingNow(now, field) !== before[field])) return { changed: true };
    const start = changes['startDate'] ?? now.start_date;
    const end = changes['endDate'] ?? now.end_date;
    return end < start ? { rule: END_BEFORE_START } : null;
  }
  // The stored status is the one the rule allowed (`statusFaults`): an Event that has moved since
  // either started or ended (the rule's words) or was switched in between (not as shown).
  if (now.status !== action['before']) {
    return eventStatusToggle(now.status) === null ? { rule: EVENT_STATUS_RULE } : { changed: true };
  }
  if (action['status'] === 'published' && action['announces'] !== announcesNow(now)) {
    return { changed: true };
  }
  return null;
}

/**
 * `eventActionMisfit` as Apply's refusal. Before the claim: `event_changed` when not as shown, else
 * the rule's 400; the draft stays open. After it (`claimed`): one refusal for either, as the Event
 * changed between the two reads.
 */
function assertEventActionFits(now: EventNow, action: Action, claimed: boolean): void {
  const misfit = eventActionMisfit(now, action);
  if (!misfit) return;
  if (claimed) throw eventChanged(EVENT_CHANGED_IN_APPLY);
  if ('changed' in misfit) throw eventChanged(EVENT_CHANGED);
  throw new BadRequestException(misfit.rule);
}

/**
 * Before Apply's claim: a draft's Event actions against the Event as it is now, so a stale draft is
 * refused and stays open, and the page never reads it as an Apply that stopped. No read when the
 * draft holds none.
 */
export async function assertEventDraftFits(
  db: SupabaseClient,
  eventId: string,
  actions: readonly Action[],
): Promise<void> {
  const ours = actions.filter((action) => isEventActionKind(action['kind']));
  if (ours.length === 0) return;
  const now = await readEventNow(db, eventId);
  for (const action of ours) assertEventActionFits(now, action, false);
}

/**
 * Apply's write of one Event action, after its claim, once the Event is read and checked again:
 * the settings through `updateEvent` with only the draft's settings, the status through
 * `publishEvent` (its first-publish announcement) or `unpublishEvent`. Each owner asks the admin
 * bar itself.
 */
export async function applyEventAction(
  db: SupabaseClient,
  events: Pick<EventsService, 'updateEvent' | 'publishEvent' | 'unpublishEvent'>,
  eventId: string,
  actorUserId: string,
  action: Action,
) {
  assertEventActionFits(await readEventNow(db, eventId), action, true);
  if (action['kind'] === 'update_event') {
    const settings = eventSettingsSchema.parse(action['changes']);
    return events.updateEvent(eventId, settings, actorUserId);
  }
  return action['status'] === 'published'
    ? events.publishEvent(eventId, actorUserId)
    : events.unpublishEvent(eventId, actorUserId);
}

const UNKNOWN: ReadableUnknown = { unknown: true };

/**
 * A stored value as the words show it: null for no value (a city cleared), a kind or a photo mode
 * only when MyClash knows it, and `UNKNOWN` for any value it cannot word (not text, a raw id).
 */
function shownValue(field: EventSettingsField, value: unknown): string | null | ReadableUnknown {
  if (value === null || value === '') return null;
  if (typeof value !== 'string' || containsUuidShape(value)) return UNKNOWN;
  if (field === 'eventKind')
    return (EVENT_KINDS as readonly string[]).includes(value) ? value : UNKNOWN;
  if (field === 'photoMode')
    return (PHOTO_MODES as readonly string[]).includes(value) ? value : UNKNOWN;
  return value;
}

/** An `update_event` action by name: each stored change, before and after (the history's words). */
export function readableEventSettings(action: Action): ReadableDraftAction {
  const changes = isRecord(action['changes']) ? action['changes'] : {};
  const before = isRecord(action['before']) ? action['before'] : {};
  const fields = EVENT_SETTINGS_FIELDS.filter((field) => Object.hasOwn(changes, field));
  // The league owner's own test (`updateEvent`): stats eligibility, not the raw kind.
  const rated = (kind: unknown) => countsTowardStats(asEventKind(kind));
  return {
    kind: 'update_event',
    changes: fields.map((field) => ({
      field,
      before: shownValue(field, before[field]),
      after: shownValue(field, changes[field]),
    })),
    recomputesLeagues:
      fields.includes('eventKind') && rated(before['eventKind']) !== rated(changes['eventKind']),
  };
}

/** A `set_event_status` action by name; one of no known status is unsupported. */
export function readableEventStatus(action: Action): ReadableDraftAction {
  const status = action['status'];
  if (status !== 'published' && status !== 'draft') return { kind: 'unsupported' };
  return {
    kind: 'set_event_status',
    status,
    announces: status === 'published' && action['announces'] === true,
  };
}
