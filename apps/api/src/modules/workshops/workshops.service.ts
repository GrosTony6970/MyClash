/**
 * workshops.service.ts — T-801
 *
 * CRUD for workshops, instructors, sessions.
 *
 * Column names here track the migration schema (the deploy source of
 * truth): `workshops.title/short_description/description_md`,
 * `workshop_sessions.starts_at/ends_at/location_label`,
 * `workshop_instructors.global_person_id/display_name`. List/get
 * responses are hand-mapped to a stable camelCase DTO (there is no
 * global snake→camel transform) so both front-ends consume one shape.
 */

import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { storageFailed } from '../../common/storage-answer';
import { ensurePublicBucket } from '../../common/storage-bucket';
import { FollowNotificationSchedulerService } from '../../workers/follow-notification-scheduler.worker';
import { NotificationSchedulerService } from '../../workers/notification-scheduler.worker';
import {
  placeOf,
  SESSION_PLACE_COLUMNS,
  type SessionPlace,
} from '../../workers/workshop-move-notice';
import { resolveCatalogWeapon } from '../fighters/weapon-catalog.util';
import { NotificationEventsService } from '../notifications/event-handlers/notification-events.service';
import { OrganizationsService } from '../organizations/organizations.service';
import { WORKSHOP_MANAGE_ROLE } from '../../common/auth/workshop-authz';
import { canReadEvent, type PublicReader } from '../../common/auth/competition-visibility';
import { PrivacyService } from '../persons/privacy.service';
import { SupabaseService } from '../supabase/supabase.service';
import { isSessionCancelled, sessionCancelledRefusal } from './session-cancelled';
import { inStartOrder } from './session-order';
import { textOrNull, writeTexts } from './workshop-text';
import { bookedPersonIds } from './workshop-booked-people';
import { PUBLIC_WORKSHOP_STATUSES } from './workshop-visibility';
import {
  ALLOWED_WORKSHOP_LOGO_MIME_TYPES,
  WORKSHOP_LOGO_BUCKET,
  WORKSHOP_LOGO_MAX_BYTES,
} from './workshop-assets';
import { deleteInstructorPhotoFolder, deleteInstructorPhotosOf } from './workshop-instructor-photo';
import {
  type InstructorDetails,
  PUBLIC_INSTRUCTOR_COLUMNS,
  type PublicInstructorLine,
  publicInstructors,
} from './instructor-about';
import { databaseFailed, reportDatabaseFault } from '../../common/database-failed';
import { assertBreakInHours, assertSessionInHours } from '../schedule/day-hours-guard';

/** Multipart file payload for the workshop logo upload endpoint. */
export interface WorkshopLogoUpload {
  buffer: Buffer;
  filename: string;
  mimetype: string;
}

export interface CreateWorkshopDto {
  slug: string;
  title: string;
  shortDescription?: string | null;
  prerequisites?: string | null;
  descriptionMd?: string | null;
  category?: string | null;
  level?: string | null;
  /** Weapon/discipline (free text), like tournaments.weapon. */
  weapon?: string | null;
  language?: string | null;
  capacity?: number | null;
  /** Optional default duration; sessions derive end time from it. */
  durationMinutes?: number | null;
  status?: string | null;
  /** Optional identity color (ColorToken string), like tournaments.color. */
  color?: string | null;
  /**
   * Default venue for this workshop. Sessions of this workshop
   * pre-fill their own venue_id from this column at create time;
   * the operator can still override per session. Must belong to the
   * same org as the workshop's event — the service rejects cross-org
   * references.
   */
  venueId?: string | null;
  /** The front desk ticks this Workshop's people on the day they arrive (rulings 540, 543). */
  autoCheckIn?: boolean;
  /** Off: a booking of a full session is refused instead of queued (0280). Default on. */
  waitlistEnabled?: boolean;
}

export interface UpdateWorkshopDto {
  title?: string;
  shortDescription?: string | null;
  prerequisites?: string | null;
  descriptionMd?: string | null;
  category?: string | null;
  level?: string | null;
  /** Weapon/discipline (free text); send `null` to clear. */
  weapon?: string | null;
  language?: string | null;
  capacity?: number | null;
  durationMinutes?: number | null;
  status?: string | null;
  /** Optional identity color (ColorToken string); send `null` to clear. */
  color?: string | null;
  /**
   * Repoint the workshop's default venue. Send `null` to clear it
   * (subsequent sessions will not pre-fill a venue).
   */
  venueId?: string | null;
  /** The front desk ticks this Workshop's people on the day they arrive (rulings 540, 543). */
  autoCheckIn?: boolean;
  /** Off: a booking of a full session is refused instead of queued (0280). */
  waitlistEnabled?: boolean;
  /**
   * Workshop logo URL. Set via the dedicated upload endpoint; the
   * update path only carries it so the operator can clear it — send
   * `null` to remove the logo.
   */
  coverImageUrl?: string | null;
}

export interface CreateSessionDto {
  startTime: string; // ISO
  endTime: string; // ISO
  location?: string;
  status?: string;
  /**
   * Org-level venue this session happens in. The venue must belong
   * to the workshop's event's org — the service rejects cross-org
   * references.
   */
  venueId?: string | null;
  /**
   * Optional area inside the venue. Required only when the operator
   * has split the venue into 2+ areas; otherwise the session links
   * to the venue directly.
   */
  areaId?: string | null;
}

// ── DTO (stable camelCase wire contract) ───────────────────────────────────────

interface NamedRef {
  id: string;
  name: string;
}

export interface WorkshopSessionView {
  id: string;
  startsAt: string | null;
  endsAt: string | null;
  locationLabel: string | null;
  venueId: string | null;
  areaId: string | null;
  venue: NamedRef | null;
  area: NamedRef | null;
  /** Effective capacity = workshop capacity (sessions have no own column). */
  capacity: number | null;
  confirmedCount: number;
  status: string | null;
}

export interface WorkshopView {
  id: string;
  slug: string;
  title: string;
  /** The front desk's auto check-in switch: on the organiser's reads only, never a public one. */
  autoCheckIn?: boolean;
  shortDescription: string | null;
  /** What a learner should know or bring (ruling 557). */
  prerequisites: string | null;
  descriptionMd: string | null;
  category: string | null;
  level: string | null;
  /** Weapon/discipline (free text), like tournaments.weapon. */
  weapon: string | null;
  language: string | null;
  capacity: number | null;
  /** Off: a full session takes no more bookings, and its page says "Full" (0280). */
  waitlistEnabled: boolean;
  durationMinutes: number | null;
  status: string;
  sortOrder: number;
  /** Optional identity color (ColorToken string), like tournaments.color. */
  color: string | null;
  /** Workshop logo (square PNG) public URL, or null when unset. */
  coverImageUrl: string | null;
  venueId: string | null;
  venue: NamedRef | null;
  /** Event IANA timezone — set on public reads so the FE renders in event time. */
  eventTimezone: string | null;
  /**
   * `hasDetails` (organiser reads only): this Workshop says something of its own about them.
   * `about` (the public Workshop page's read only): the bio, club and photo it shows (3.6).
   */
  instructors: Array<{
    globalPersonId: string | null;
    displayName: string;
    hasDetails?: boolean;
    about?: InstructorDetails;
  }>;
  /**
   * True when the CALLER is a listed instructor of this workshop — they teach
   * it, so they can't take a participant seat. Caller-scoped, therefore only
   * populated on the single-workshop public read; always false elsewhere
   * (notably the cacheable catalog list, which is caller-independent).
   */
  viewerIsInstructor: boolean;
  sessions: WorkshopSessionView[];
}

/**
 * A workshop-only break bar (lunch, pause…). Shared verbatim by the organizer
 * board and the public schedule grid, so both draw the same bands.
 */
export interface WorkshopBreakView {
  id: string;
  dayIndex: number;
  /** Wall-clock "HH:MM" in the event timezone. */
  startTime: string;
  endTime: string;
  label: string | null;
  /** Raw hex from the organizer's swatch picker, or null for the neutral bar. */
  color: string | null;
}

// ── Raw row shapes (as returned by Supabase, snake_case) ───────────────────────

interface StoredBreak {
  event_id: string;
  day_index: number;
  start_time: string;
  end_time: string;
}

interface RawSession {
  id: string;
  starts_at: string | null;
  ends_at: string | null;
  location_label: string | null;
  venue_id: string | null;
  area_id: string | null;
  venues: NamedRef | null;
  venue_areas: NamedRef | null;
  status: string | null;
}

interface RawInstructor {
  global_person_id: string | null;
  display_name: string;
  /**
   * What this Workshop says of them (2.6b): read by the organiser's reads and the public
   * Workshop page's (3.6, with the profile embedded: `PublicInstructorLine`); never the list's.
   */
  bio?: string | null;
  affiliation?: string | null;
  photo_url?: string | null;
}

interface RawWorkshop {
  id: string;
  slug: string;
  title: string;
  short_description: string | null;
  prerequisites: string | null;
  description_md: string | null;
  category: string | null;
  level: string | null;
  weapon: string | null;
  language: string | null;
  capacity: number | null;
  waitlist_enabled: boolean;
  duration_minutes: number | null;
  status: string | null;
  sort_order: number | null;
  color: string | null;
  cover_image_url: string | null;
  venue_id: string | null;
  /** Read by the organiser's reads only (`ORGANISER_WORKSHOP_SELECT`). */
  auto_check_in?: boolean;
  venues: NamedRef | null;
  // A Workshop has several sessions (0257), so PostgREST embeds them as an array.
  workshop_sessions: RawSession[] | null;
  workshop_instructors: RawInstructor[] | null;
}

/** 14:00 to 13:00 is a mistake: the board drew a sliver, and a teacher's clash went unseen. */
function assertEndsAfterStart(start: string | null | undefined, end: string | null | undefined) {
  if (start && end && Date.parse(end) <= Date.parse(start)) {
    throw new BadRequestException('A session must end after it starts');
  }
}

/** A new Workshop's row, with the defaults of a form that left a field out. */
function newWorkshopRow(eventId: string, dto: CreateWorkshopDto, weapon: string | null) {
  return {
    event_id: eventId,
    slug: dto.slug,
    title: dto.title.trim(),
    short_description: textOrNull(dto.shortDescription) ?? null,
    prerequisites: textOrNull(dto.prerequisites) ?? null,
    description_md: dto.descriptionMd ?? null,
    category: dto.category ?? null,
    level: dto.level ?? 'all',
    weapon,
    language: dto.language ?? 'fr',
    capacity: dto.capacity ?? null,
    duration_minutes: dto.durationMinutes ?? null,
    status: dto.status ?? 'draft',
    color: dto.color ?? null,
    venue_id: dto.venueId ?? null,
    auto_check_in: dto.autoCheckIn ?? false,
    waitlist_enabled: dto.waitlistEnabled ?? true,
  };
}

function sessionsInOrder(row: RawWorkshop): RawSession[] {
  return inStartOrder(row.workshop_sessions ?? [], (s) => s.starts_at);
}

const workshopSelect = (instructorColumns: string) => `
  id, slug, title, short_description, prerequisites, description_md, category, level, weapon, language,
  capacity, waitlist_enabled, duration_minutes, status, sort_order, color, cover_image_url, venue_id,
  venues ( id, name ),
  workshop_sessions ( id, starts_at, ends_at, location_label, venue_id, area_id, status, venues ( id, name ), venue_areas ( id, name ) ),
  workshop_instructors ( ${instructorColumns} )
`;

const WORKSHOP_SELECT = workshopSelect('global_person_id, display_name');

/** The public Workshop page adds what it says about each instructor (3.6); the list does not. */
const PUBLIC_DETAIL_WORKSHOP_SELECT = workshopSelect(PUBLIC_INSTRUCTOR_COLUMNS);

/**
 * The organiser's reads add the Workshop's own settings the public pages never show: the front
 * desk's auto check-in switch (rulings 540, 543), and whether this Workshop says something of its
 * own about an instructor (2.6b), so unticking them can ask first (561).
 */
const ORGANISER_WORKSHOP_SELECT = `${workshopSelect(
  'global_person_id, display_name, bio, affiliation, photo_url',
).trimEnd()},
  auto_check_in
`;

@Injectable()
export class WorkshopsService {
  private readonly logger = new Logger(WorkshopsService.name);

  constructor(
    private readonly supabase: SupabaseService,
    private readonly notifications: NotificationSchedulerService,
    private readonly notificationEvents: NotificationEventsService,
    private readonly orgs: OrganizationsService,
    private readonly privacy: PrivacyService,
    private readonly followNotifications: FollowNotificationSchedulerService,
  ) {}

  // ── List workshops for event ──────────────────────────────────────────────────

  /** Drafts included — for any member of the Event's organisation (ruling 75). */
  async listWorkshops(eventId: string, userId: string): Promise<WorkshopView[]> {
    await this.assertCanReadEvent(eventId, userId);
    const { data, error } = await this.supabase.service
      .from('workshops')
      .select(ORGANISER_WORKSHOP_SELECT)
      .eq('event_id', eventId)
      .order('sort_order', { ascending: true })
      .order('title', { ascending: true });

    if (error) throw databaseFailed('the read of workshops', error);
    const rows = (data ?? []) as unknown as RawWorkshop[];
    const counts = await this.confirmedCountsForWorkshops(rows);
    return rows.map((row) => this.organiserView(row, counts));
  }

  // ── Public reads (slug-based, status-gated) ─────────────────────────────────────

  /**
   * Public workshop catalog for an event, resolved by event slug. Returns
   * only published/running/completed workshops. Instructors who set the
   * per-person "hide my workshops publicly" flag are dropped from the
   * instructor lists (the workshop itself stays public). A draft Event's list
   * answers an outsider as an unknown slug's (rulings 81-83).
   */
  async listPublicWorkshops(eventSlug: string, reader: PublicReader): Promise<WorkshopView[]> {
    const event = await this.resolveEventBySlug(eventSlug, reader);
    if (!event) return [];

    const { data, error } = await this.supabase.service
      .from('workshops')
      .select(WORKSHOP_SELECT)
      .eq('event_id', event.id)
      .in('status', PUBLIC_WORKSHOP_STATUSES)
      .order('sort_order', { ascending: true })
      .order('title', { ascending: true });

    if (error) throw databaseFailed('the read of workshops', error);
    const rows = (data ?? []) as unknown as RawWorkshop[];
    const counts = await this.confirmedCountsForWorkshops(rows);
    const views = rows.map((row) => ({
      ...this.mapWorkshop(row, counts),
      eventTimezone: event.timezone,
    }));
    return this.applyInstructorPrivacy(views);
  }

  /**
   * Public single workshop by (event slug, workshop slug), status-gated.
   *
   * `userId` is the caller's auth id ('anonymous' when signed out) and
   * `viewerRosterRow` her roster row at the Event, an account's or a guest
   * session's. They only drive `viewerIsInstructor`, so the page can grey out
   * its own register button. Nothing about the caller is exposed to anyone else.
   */
  async getPublicWorkshopBySlug(
    eventSlug: string,
    workshopSlug: string,
    reader: PublicReader,
    userId = 'anonymous',
    viewerRosterRow: (eventId: string) => Promise<string | null> = async () => null,
  ): Promise<WorkshopView> {
    const event = await this.resolveEventBySlug(eventSlug, reader);
    if (!event) throw new NotFoundException(`Workshop "${workshopSlug}" not found`);

    const { data, error } = await this.supabase.service
      .from('workshops')
      .select(PUBLIC_DETAIL_WORKSHOP_SELECT)
      .eq('event_id', event.id)
      .eq('slug', workshopSlug)
      .in('status', PUBLIC_WORKSHOP_STATUSES)
      .maybeSingle();

    if (error) throw databaseFailed('the read of workshops', error);
    if (!data) throw new NotFoundException(`Workshop "${workshopSlug}" not found`);
    const row = data as unknown as RawWorkshop;
    const counts = await this.confirmedCountsForWorkshops([row]);
    // Read from the RAW instructor rows, before applyInstructorPrivacy — an
    // instructor who hid themselves publicly is dropped from `instructors`
    // below and would otherwise read as false on their own workshop.
    // The profile the account holds, and the profile of the caller's roster row: the
    // booking door refuses by the second (`EnrollmentService`), and a guest has only it
    // (operator ruling 272).
    const viewerGlobalIds = [
      await this.profileOfViewer(row.id, () => this.resolveClaimedGlobalPersonId(userId)),
      await this.profileOfViewer(row.id, async () =>
        this.globalPersonOfRosterRow(await viewerRosterRow(event.id)),
      ),
    ];
    const viewerIsInstructor = (row.workshop_instructors ?? []).some(
      (i) => i.global_person_id !== null && viewerGlobalIds.includes(i.global_person_id),
    );
    const view = {
      ...this.mapWorkshop(row, counts),
      eventTimezone: event.timezone,
      viewerIsInstructor,
      instructors: publicInstructors(row.workshop_instructors as PublicInstructorLine[] | null),
    };
    const [withPrivacy] = await this.applyInstructorPrivacy([view]);
    return withPrivacy!;
  }

  /** Drop instructors who hide their workshops (a global choice, ruling 132) from public DTOs. */
  private async applyInstructorPrivacy(views: WorkshopView[]): Promise<WorkshopView[]> {
    const globalIds = views.flatMap((w) =>
      w.instructors.map((i) => i.globalPersonId).filter((id): id is string => Boolean(id)),
    );
    if (globalIds.length === 0) return views;
    const hidden = await this.privacy.hiddenWorkshopGlobalPersonIds(globalIds);
    if (hidden.size === 0) return views;
    return views.map((w) => ({
      ...w,
      instructors: w.instructors.filter((i) => !(i.globalPersonId && hidden.has(i.globalPersonId))),
    }));
  }

  /**
   * The Event behind a public slug read, or null when the slug is unknown — and
   * when the Event is a draft or test Event the caller may not see, so the route
   * answers it as an unknown slug (rulings 81-83, 97). A failed read is a 5xx,
   * not "unknown".
   */
  private async resolveEventBySlug(
    eventSlug: string,
    reader: PublicReader,
  ): Promise<{ id: string; timezone: string } | null> {
    const { data, error } = await this.supabase.service
      .from('events')
      .select('id, timezone, status, organization_id, event_kind')
      .eq('slug', eventSlug)
      .limit(1)
      .maybeSingle();
    if (error) throw new Error(`event read failed: ${error.message}`);
    if (!data) return null;
    const row = data as {
      id: string;
      timezone: string | null;
      status: string;
      organization_id: string;
      event_kind: string | null;
    };
    if (!(await canReadEvent({ supabase: this.supabase, orgs: this.orgs }, row, reader))) {
      return null;
    }
    return { id: row.id, timezone: row.timezone ?? 'Europe/Paris' };
  }

  // ── Get one workshop ──────────────────────────────────────────────────────────

  /**
   * One workshop in full — for any member of its OWN Event's organisation
   * (ruling 75), checked before the workshop itself is read.
   */
  async getWorkshop(workshopId: string, userId: string): Promise<WorkshopView> {
    await this.assertCanReadEvent(await this.resolveWorkshopEvent(workshopId), userId);

    const { data, error } = await this.supabase.service
      .from('workshops')
      .select(ORGANISER_WORKSHOP_SELECT)
      .eq('id', workshopId)
      .maybeSingle();

    if (error) throw databaseFailed('the read of workshops', error);
    if (!data) throw new NotFoundException(`Workshop ${workshopId} not found`);
    const row = data as unknown as RawWorkshop;
    const counts = await this.confirmedCountsForWorkshops([row]);
    return this.organiserView(row, counts);
  }

  // ── Create workshop ───────────────────────────────────────────────────────────

  async createWorkshop(eventId: string, dto: CreateWorkshopDto, userId: string) {
    await this.assertCanManageEvent(eventId, userId);

    // Check slug uniqueness within event
    const { data: existing, error: existingError } = await this.supabase.service
      .from('workshops')
      .select('id')
      .eq('event_id', eventId)
      .eq('slug', dto.slug)
      .maybeSingle();
    if (existingError) throw databaseFailed('the read of workshops', existingError);

    if (existing) throw new ConflictException(`Workshop slug "${dto.slug}" already exists`);

    // Cross-org guard: a workshop's default venue must belong to the
    // same org as its event. Mirrors the session-level guard so the
    // operator can't pick a sibling-org venue from the picker.
    if (dto.venueId) {
      await this.assertVenueBelongsToEventsOrg(dto.venueId, eventId);
    }

    // Strict catalog-only weapon (mirrors tournaments): a non-empty value must
    // resolve to an active weapon_catalog entry; the canonical name is stored.
    const weapon = dto.weapon?.trim()
      ? await resolveCatalogWeapon(this.supabase.service, dto.weapon)
      : null;

    const { data, error } = await this.supabase.service
      .from('workshops')
      .insert(newWorkshopRow(eventId, dto, weapon))
      .select('*')
      .single();

    if (error) throw databaseFailed('the write of workshops', error);
    return data;
  }

  // ── Update workshop ───────────────────────────────────────────────────────────

  async updateWorkshop(workshopId: string, dto: UpdateWorkshopDto, userId: string) {
    const eventId = await this.resolveWorkshopEvent(workshopId);
    await this.assertCanManageEvent(eventId, userId);

    // Repointing the workshop's default venue needs the same cross-org
    // guard the create path enforces.
    if (dto.venueId) {
      await this.assertVenueBelongsToEventsOrg(dto.venueId, eventId);
    }

    const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (dto.title !== undefined) updates['title'] = dto.title.trim();
    writeTexts(updates, dto);
    if (dto.descriptionMd !== undefined) updates['description_md'] = dto.descriptionMd;
    if (dto.category !== undefined) updates['category'] = dto.category;
    if (dto.level !== undefined) updates['level'] = dto.level;
    if (dto.weapon !== undefined)
      updates['weapon'] = await this.weaponToSave(workshopId, dto.weapon);
    if (dto.language !== undefined) updates['language'] = dto.language;
    if (dto.capacity !== undefined) updates['capacity'] = dto.capacity;
    if (dto.durationMinutes !== undefined) updates['duration_minutes'] = dto.durationMinutes;
    if (dto.status !== undefined) updates['status'] = dto.status;
    if (dto.color !== undefined) updates['color'] = dto.color;
    if (dto.coverImageUrl !== undefined) updates['cover_image_url'] = dto.coverImageUrl;
    if (dto.venueId !== undefined) updates['venue_id'] = dto.venueId;
    if (dto.autoCheckIn !== undefined) updates['auto_check_in'] = dto.autoCheckIn;
    if (dto.waitlistEnabled !== undefined) updates['waitlist_enabled'] = dto.waitlistEnabled;

    const { data, error } = await this.supabase.service
      .from('workshops')
      .update(updates)
      .eq('id', workshopId)
      .select('*')
      .single();

    if (error) throw databaseFailed('the write of workshops', error);
    return data;
  }

  /**
   * Delete a Workshop nobody is booked on (operator ruling, 2026-11-09). A confirmed seat, a place
   * on the waitlist or an intent refuses it, named so the page says it: the organiser removes the
   * session first, which tells those people (`deleteSession`). With it go its sessions and the
   * bookings left on them (refused or cancelled), its instructors and its ratings (ON DELETE
   * CASCADE). Its photos stay, no longer tagged with it, and so does a legacy programme block that
   * named it (both SET NULL).
   *
   * The race: a booking that lands between the count and the delete goes with it, untold. It needs
   * a first person to book an empty Workshop in the instant its organiser deletes it; accepted.
   */
  async deleteWorkshop(workshopId: string, userId: string): Promise<void> {
    const eventId = await this.resolveWorkshopEvent(workshopId);
    await this.assertCanManageEvent(eventId, userId);

    const db = this.supabase.service;
    const sessions = await db.from('workshop_sessions').select('id').eq('workshop_id', workshopId);
    if (sessions.error) throw databaseFailed('the read of workshop_sessions', sessions.error);
    const sessionIds = ((sessions.data ?? []) as Array<{ id: string }>).map((s) => s.id);
    if (sessionIds.length > 0) {
      // A count that failed is no "nobody": read as 0, the delete would take the bookings untold.
      const { count, error } = await db
        .from('workshop_enrollments')
        .select('id', { count: 'exact', head: true })
        .in('workshop_session_id', sessionIds)
        .in('status', ['confirmed', 'waitlisted', 'intent']);
      if (error) throw databaseFailed('the read of workshop_enrollments', error);
      if ((count ?? 0) > 0) {
        throw new ConflictException({
          error: 'WorkshopHasBookings',
          message: 'People are booked on this workshop. Remove its sessions first.',
        });
      }
    }

    await deleteInstructorPhotosOf(db, { workshopId });
    const { error } = await db.from('workshops').delete().eq('id', workshopId);
    if (error) throw databaseFailed('the write of workshops', error);
  }

  /**
   * Instructor-scoped workshop edit: only weapon / description / level / language, the
   * catalogue line and prerequisites (ruling 557), and the waiting-list switch (0280),
   * authorized for an instructor of the workshop (or org workshop_lead+). Weapon
   * is validated against the catalog exactly like the organizer update path.
   */
  async updateWorkshopByInstructor(
    workshopId: string,
    dto: {
      weapon?: string | null;
      descriptionMd?: string | null;
      level?: string | null;
      language?: string | null;
      shortDescription?: string | null;
      prerequisites?: string | null;
      waitlistEnabled?: boolean;
    },
    userId: string,
  ) {
    await this.assertCanManageWorkshopAsInstructorOrLead(workshopId, userId);

    const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
    writeTexts(updates, dto);
    if (dto.waitlistEnabled !== undefined) updates['waitlist_enabled'] = dto.waitlistEnabled;
    if (dto.descriptionMd !== undefined) updates['description_md'] = dto.descriptionMd;
    if (dto.level !== undefined) updates['level'] = dto.level;
    if (dto.language !== undefined) updates['language'] = dto.language;
    if (dto.weapon !== undefined)
      updates['weapon'] = await this.weaponToSave(workshopId, dto.weapon);

    const { data, error } = await this.supabase.service
      .from('workshops')
      .update(updates)
      .eq('id', workshopId)
      .select('*')
      .single();
    if (error) throw databaseFailed('the write of workshops', error);
    return data;
  }

  /**
   * The weapon a save writes: one of the catalogue, or none. The Workshop's own weapon is taken as
   * it is, even when the catalogue no longer has it, so an unrelated edit never 400s.
   */
  private async weaponToSave(workshopId: string, weapon: string | null): Promise<string | null> {
    const submitted = weapon?.trim() ?? '';
    if (!submitted) return null;
    const { data, error } = await this.supabase.service
      .from('workshops')
      .select('weapon')
      .eq('id', workshopId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of workshops', error);
    const current = String((data as { weapon?: string | null } | null)?.weapon ?? '').trim();
    return submitted === current
      ? current
      : await resolveCatalogWeapon(this.supabase.service, submitted);
  }

  // ── Upload workshop logo ────────────────────────────────────────────────────────

  /**
   * Upload a per-workshop logo. Mirrors `EventsService.uploadLogo`: the
   * FE bakes a square PNG (via the shared LogoCropperModal) before
   * POSTing, we validate size + MIME, store it under a dedicated
   * `workshop-assets` bucket, and write the public URL back to
   * `workshops.cover_image_url`. Auth reuses the same `workshop_lead+`
   * gate as the rest of the write path.
   */
  async uploadLogo(
    workshopId: string,
    userId: string,
    file: WorkshopLogoUpload,
  ): Promise<{ url: string }> {
    const eventId = await this.resolveWorkshopEvent(workshopId);
    await this.assertCanManageEvent(eventId, userId);

    if (!file.buffer.length) throw new BadRequestException('No logo file uploaded.');
    if (!ALLOWED_WORKSHOP_LOGO_MIME_TYPES.has(file.mimetype)) {
      throw new BadRequestException('Logo upload must be a PNG, JPEG, or WebP image.');
    }

    await ensurePublicBucket(
      this.supabase.service.storage,
      WORKSHOP_LOGO_BUCKET,
      WORKSHOP_LOGO_MAX_BYTES,
      ALLOWED_WORKSHOP_LOGO_MIME_TYPES,
    );
    const extension =
      file.mimetype === 'image/png' ? 'png' : file.mimetype === 'image/webp' ? 'webp' : 'jpg';
    const safeBase = file.filename
      .toLowerCase()
      .replace(/\.[^.]+$/u, '')
      .replace(/[^a-z0-9-]+/gu, '-')
      .replace(/^-+|-+$/gu, '')
      .slice(0, 60);
    const path = `workshops/${workshopId}/logo-${Date.now()}-${safeBase || 'image'}.${extension}`;

    const { error } = await this.supabase.service.storage
      .from(WORKSHOP_LOGO_BUCKET)
      .upload(path, file.buffer, { contentType: file.mimetype, upsert: true });
    if (error) throw storageFailed('the upload of a workshop logo', error);

    const { data } = this.supabase.service.storage.from(WORKSHOP_LOGO_BUCKET).getPublicUrl(path);
    const url = data.publicUrl;

    const { error: updateError } = await this.supabase.service
      .from('workshops')
      .update({ cover_image_url: url, updated_at: new Date().toISOString() })
      .eq('id', workshopId);
    if (updateError) throw databaseFailed('the write of workshops', updateError);

    return { url };
  }

  // ── Add instructor ────────────────────────────────────────────────────────────

  /**
   * Tag a global person as an instructor on a workshop. `display_name`
   * is NOT NULL in the schema, so it is resolved from global_persons.
   */
  async addInstructor(workshopId: string, globalPersonId: string, userId: string) {
    await this.assertCanManageEvent(await this.resolveWorkshopEvent(workshopId), userId);

    const { data: person, error: personError } = await this.supabase.service
      .from('global_persons')
      .select('display_name, given_name, family_name')
      .eq('id', globalPersonId)
      .maybeSingle();
    if (personError) throw databaseFailed('the read of global_persons', personError);
    if (!person) throw new BadRequestException(`Global person ${globalPersonId} not found`);
    const p = person as { display_name?: string; given_name?: string; family_name?: string };
    const displayName =
      p.display_name?.trim() ||
      [p.given_name, p.family_name].filter(Boolean).join(' ').trim() ||
      'Instructor';

    const { data, error } = await this.supabase.service
      .from('workshop_instructors')
      .upsert(
        { workshop_id: workshopId, global_person_id: globalPersonId, display_name: displayName },
        { onConflict: 'workshop_id,global_person_id' },
      )
      .select('*')
      .single();

    if (error) throw databaseFailed('the write of workshop_instructors', error);
    await this.tickGlobalInstructor(globalPersonId);
    return data;
  }

  /**
   * Unticks an instructor: their line goes, and with it what this Workshop said about them (561),
   * its photo files first. A storage failure refuses the untick before the line goes, so nothing
   * is left that no line names, and the organiser can try again.
   */
  async removeInstructor(workshopId: string, globalPersonId: string, userId: string) {
    await this.assertCanManageEvent(await this.resolveWorkshopEvent(workshopId), userId);
    const { data: line, error: readError } = await this.supabase.service
      .from('workshop_instructors')
      .select('id')
      .eq('workshop_id', workshopId)
      .eq('global_person_id', globalPersonId)
      .maybeSingle();
    if (readError) throw databaseFailed('the read of workshop_instructors', readError);
    if (line) {
      await deleteInstructorPhotoFolder(this.supabase.service.storage, (line as { id: string }).id);
    }
    const { error } = await this.supabase.service
      .from('workshop_instructors')
      .delete()
      .eq('workshop_id', workshopId)
      .eq('global_person_id', globalPersonId);
    if (error) throw databaseFailed('the write of workshop_instructors', error);
  }

  // ── Event instructor roster (event-scoped; mirrors referees, no global flag) ────

  /** Tagged instructors for an event: [{ personId (= global_persons.id), displayName }]. */
  async listEventInstructors(
    eventId: string,
    userId: string,
  ): Promise<Array<{ personId: string; displayName: string }>> {
    await this.assertCanReadEvent(eventId, userId);
    const { data, error } = await this.supabase.service
      .from('event_instructors')
      .select('person_id, global_persons ( display_name, given_name, family_name )')
      .eq('event_id', eventId);
    if (error) throw databaseFailed('the read of event_instructors', error);
    type Gp = { display_name?: string; given_name?: string; family_name?: string };
    return (data ?? []).map((raw) => {
      const r = raw as unknown as { person_id: string; global_persons: Gp | Gp[] | null };
      const gp = Array.isArray(r.global_persons) ? (r.global_persons[0] ?? null) : r.global_persons;
      const displayName =
        gp?.display_name?.trim() ||
        [gp?.given_name, gp?.family_name].filter(Boolean).join(' ').trim() ||
        'Instructor';
      return { personId: r.person_id, displayName };
    });
  }

  /** Tag a person as an instructor for this event (idempotent). */
  async tagEventInstructor(eventId: string, personId: string, userId: string): Promise<void> {
    await this.assertCanManageEvent(eventId, userId);
    const globalPersonId = await this.resolveGlobalPersonId(personId, eventId);
    const { error } = await this.supabase.service
      .from('event_instructors')
      .upsert(
        { event_id: eventId, person_id: globalPersonId },
        { onConflict: 'event_id,person_id', ignoreDuplicates: true },
      );
    if (error) throw databaseFailed('the write of event_instructors', error);
    await this.tickGlobalInstructor(globalPersonId);
  }

  /** Untag a person as an instructor for this event. */
  async untagEventInstructor(eventId: string, personId: string, userId: string): Promise<void> {
    await this.assertCanManageEvent(eventId, userId);
    const globalPersonId = await this.resolveGlobalPersonId(personId, eventId);
    const { error } = await this.supabase.service
      .from('event_instructors')
      .delete()
      .eq('event_id', eventId)
      .eq('person_id', globalPersonId);
    if (error) throw databaseFailed('the write of event_instructors', error);
  }

  /**
   * Resolve a caller-supplied id to a global_persons.id. Accepts either a
   * global_persons.id directly or an event-scoped persons.id (resolved via
   * persons.global_person_id) — mirrors ensureEventReferee.
   */
  private async resolveGlobalPersonId(personId: string, eventId: string): Promise<string> {
    const { data: gp, error: gpError } = await this.supabase.service
      .from('global_persons')
      .select('id')
      .eq('id', personId)
      .maybeSingle();
    if (gpError) throw databaseFailed('the read of global_persons', gpError);
    if (gp) return personId;

    const { data: personsRow, error: personsRowError } = await this.supabase.service
      .from('persons')
      .select('global_person_id')
      .eq('id', personId)
      .eq('event_id', eventId)
      .maybeSingle();
    if (personsRowError) throw databaseFailed('the read of persons', personsRowError);
    const linked = (personsRow as { global_person_id: string | null } | null)?.global_person_id;
    if (linked) return linked;
    if (personsRow) {
      throw new BadRequestException(
        `Participant ${personId} has no global profile — link or create one first.`,
      );
    }
    throw new BadRequestException(`Global person ${personId} not found.`);
  }

  /**
   * Tick-only: mark the person's global `is_instructor` flag true. Mirrors the
   * referee auto-tick (ensureEventReferee) — never auto-cleared, so untagging an
   * event instructor or removing a workshop instructor leaves the flag set. The
   * `.eq('is_instructor', false)` guard skips needless writes.
   */
  private async tickGlobalInstructor(globalPersonId: string): Promise<void> {
    const { error } = await this.supabase.service
      .from('global_persons')
      .update({ is_instructor: true, updated_at: new Date().toISOString() })
      .eq('id', globalPersonId)
      .eq('is_instructor', false);
    // They teach by now: only the tick on their profile is missing.
    if (error)
      reportDatabaseFault('the write of global_persons', error, 'workshops/instructor-tick');
  }

  // ── Create session ────────────────────────────────────────────────────────────

  async createSession(workshopId: string, dto: CreateSessionDto, userId: string) {
    const eventId = await this.resolveWorkshopEvent(workshopId);
    await this.assertCanManageEvent(eventId, userId);
    assertEndsAfterStart(dto.startTime, dto.endTime);
    const times = { startsAt: dto.startTime, endsAt: dto.endTime };
    await assertSessionInHours(this.supabase.service, eventId, times, null, this.logger);

    if (dto.venueId) {
      await this.assertVenueBelongsToEventsOrg(dto.venueId, eventId);
    }
    if (dto.areaId) {
      await this.assertAreaBelongsToVenue(dto.areaId, dto.venueId ?? null, eventId);
    }

    // A Workshop runs several sessions (0257, ruling 515): each call adds one. A session is moved
    // by its id (`updateSession`), so a new one is never a move and nobody is told one.
    const { data, error } = await this.supabase.service
      .from('workshop_sessions')
      .insert({
        workshop_id: workshopId,
        starts_at: dto.startTime,
        ends_at: dto.endTime,
        location_label: dto.location ?? null,
        venue_id: dto.venueId ?? null,
        area_id: dto.areaId ?? null,
        status: dto.status ?? 'scheduled',
      })
      .select('*')
      .single();

    if (error) throw databaseFailed('the write of workshop_sessions', error);
    const createdSessionId = (data as { id: string }).id;
    await this.notifications.scheduleWorkshopSessionStarting(createdSessionId);
    await this.followNotifications.scheduleWorkshopStarting(createdSessionId);
    return data;
  }

  /** Where a session runs now; null when there is none. */
  private async sessionPlace(sessionId: string) {
    const { data, error } = await this.supabase.service
      .from('workshop_sessions')
      .select(SESSION_PLACE_COLUMNS)
      .eq('id', sessionId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of workshop_sessions', error);
    return data ? placeOf(data as Parameters<typeof placeOf>[0]) : null;
  }

  /**
   * Queue the "session moved" notice (operator ruling, 2026-11-09). Best effort: the move is
   * saved, and a queue that fails must not answer it as refused. The failure is logged, and the
   * next move queues the notice again.
   */
  private async tellMoved(sessionId: string, before: SessionPlace): Promise<void> {
    try {
      await this.notifications.scheduleWorkshopMoved(sessionId, before);
    } catch (err) {
      this.logger.warn(
        `Moved notice of session ${sessionId} not queued: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  // ── Update session ────────────────────────────────────────────────────────────

  async updateSession(sessionId: string, dto: Partial<CreateSessionDto>, userId: string) {
    const eventId = await this.assertCanManageSession(sessionId, userId);
    // A cancelled session is not moved (526-528): its people would be told it moved. Its status
    // alone may change, and cancelling it again tells nobody twice. The race, accepted: a cancel
    // landing between this read and the write below lets one move through, and its people hear
    // "moved" after "cancelled" (a window of one request; the board offers no such move).
    const wasCancelled = await isSessionCancelled(this.supabase.service, sessionId);
    const moves = [dto.startTime, dto.endTime, dto.location, dto.venueId, dto.areaId];
    if (wasCancelled && moves.some((value) => value !== undefined)) {
      throw sessionCancelledRefusal();
    }
    await this.assertSessionPlace(sessionId, eventId, dto);
    const before = await this.sessionPlace(sessionId);
    // One taken back from "cancelled" is placed again: the hours can have changed since.
    const isBack = wasCancelled && dto.status !== undefined && dto.status !== 'cancelled';
    if (dto.startTime !== undefined || dto.endTime !== undefined || isBack) {
      const startsAt = dto.startTime ?? before?.startsAt;
      const endsAt = dto.endTime ?? before?.endsAt;
      assertEndsAfterStart(startsAt, endsAt);
      const [db, times] = [this.supabase.service, { startsAt, endsAt }];
      await assertSessionInHours(db, eventId, times, isBack ? null : before, this.logger);
    }

    const updates: Record<string, unknown> = {};
    if (dto.startTime !== undefined) updates['starts_at'] = dto.startTime;
    if (dto.endTime !== undefined) updates['ends_at'] = dto.endTime;
    if (dto.location !== undefined) updates['location_label'] = dto.location;
    if (dto.status !== undefined) updates['status'] = dto.status;
    if (dto.venueId !== undefined) updates['venue_id'] = dto.venueId;
    if (dto.areaId !== undefined) updates['area_id'] = dto.areaId;

    const { data, error } = await this.supabase.service
      .from('workshop_sessions')
      .update(updates)
      .eq('id', sessionId)
      .select('*')
      .single();

    if (error) throw databaseFailed('the write of workshop_sessions', error);
    await this.notifications.scheduleWorkshopSessionStarting(sessionId);
    await this.followNotifications.scheduleWorkshopStarting(sessionId);
    if (dto.status === 'cancelled') {
      if (!wasCancelled) await this.notificationEvents.workshopCancelled(sessionId);
    } else if (before) {
      await this.tellMoved(sessionId, before);
    }
    return data;
  }

  // ── Delete session ────────────────────────────────────────────────────────────

  /**
   * Delete one session of a Workshop; its other sessions stay. Its bookings go
   * with it (ON DELETE CASCADE), so the people booked are told first, as a cancelled session
   * tells them.
   *
   * The order narrows a race. 1. The session is marked cancelled: the booking door refuses a
   * cancelled session from then on. A booking already past that door when it was cancelled can
   * still land after step 2 read the people, and goes untold: a window of one request. 2. The
   * notice is queued, its text and its people read now: it does not read the session when it is
   * sent, so the delete does not stop it. 3. The delete.
   *
   * A notice that cannot be queued puts the session's status back before the failure is
   * answered: nobody was told, so it must not stay cancelled while the board shows it as running.
   * A delete that fails after the notice leaves it cancelled, which is then what people were told.
   */
  async deleteSession(sessionId: string, userId: string) {
    await this.assertCanManageSession(sessionId, userId);
    const sessions = () => this.supabase.service.from('workshop_sessions');
    const read = await sessions().select('status').eq('id', sessionId).maybeSingle();
    if (read.error) throw databaseFailed('the read of workshop_sessions', read.error);
    const status = (read.data as { status?: string | null } | null)?.status ?? 'scheduled';
    // Already cancelled: its people were told then (527: the form's ✕ deletes such a session).
    if (status === 'cancelled') {
      const { error } = await sessions().delete().eq('id', sessionId);
      if (error) throw databaseFailed('the write of workshop_sessions', error);
      return;
    }
    const cancelled = await sessions().update({ status: 'cancelled' }).eq('id', sessionId);
    if (cancelled.error) throw databaseFailed('the write of workshop_sessions', cancelled.error);
    try {
      await this.notificationEvents.workshopCancelled(sessionId);
    } catch (err) {
      const back = await sessions().update({ status }).eq('id', sessionId);
      if (back.error) {
        this.logger.error(`Session ${sessionId} left cancelled, untold: ${back.error.message}`);
      }
      throw err;
    }
    const { error } = await sessions().delete().eq('id', sessionId);
    if (error) throw databaseFailed('the write of workshop_sessions', error);
  }

  /** Public authz hook for organizer actions routed through other services (e.g. promote). */
  async authorizeSession(sessionId: string, userId: string): Promise<void> {
    await this.assertCanManageSession(sessionId, userId);
  }

  // ── Session roster (instructor of the workshop, or org workshop_lead+) ──────────

  async getSessionRoster(sessionId: string, userId: string) {
    await this.assertCanManageSessionAsInstructorOrLead(sessionId, userId);

    const { data, error } = await this.supabase.service
      .from('workshop_enrollments')
      .select(
        `
        id, status, position, enrolled_at, user_id, global_person_id, checked_in_at,
        global_persons ( id, given_name, family_name )
      `,
      )
      .eq('workshop_session_id', sessionId)
      .order('position', { ascending: true, nullsFirst: false })
      .order('enrolled_at', { ascending: true });

    if (error) throw databaseFailed('the read of workshop_enrollments', error);
    type Gp = { id: string; given_name: string; family_name: string };
    const raws = (data ?? []) as unknown as Array<{
      id: string;
      status: string;
      position: number | null;
      enrolled_at: string;
      user_id: string | null;
      global_person_id: string | null;
      checked_in_at: string | null;
      global_persons: Gp | Gp[] | null;
    }>;

    // Names come from the linked global profile when set; otherwise resolve the
    // event-scoped persons row (enrollment.user_id) so self-enrolled attendees —
    // which never set global_person_id — still show a real name to the instructor.
    //
    // The CLUB always comes from the event-scoped persons row (`persons.club_id`
    // — global_persons carries no club), so this lookup runs for every enrollee,
    // not only the ones missing a global profile.
    const oneGp = (v: Gp | Gp[] | null): Gp | null => (Array.isArray(v) ? (v[0] ?? null) : v);
    const enrolleeUserIds = raws.map((e) => e.user_id).filter((id): id is string => Boolean(id));

    type Club = { id: string; name: string; abbreviation: string | null };
    const personRows = new Map<
      string,
      { givenName: string; familyName: string; club: Club | null; guest: boolean }
    >();
    if (enrolleeUserIds.length > 0) {
      const { data: persons, error: personsError } = await this.supabase.service
        .from('persons')
        .select('id, given_name, family_name, claimed_by_user_id, clubs ( id, name, abbreviation )')
        .in('id', enrolleeUserIds);
      if (personsError) throw databaseFailed('the read of persons', personsError);
      for (const p of (persons ?? []) as unknown as Array<{
        id: string;
        given_name: string;
        family_name: string;
        claimed_by_user_id: string | null;
        clubs: Club | Club[] | null;
      }>) {
        const club = Array.isArray(p.clubs) ? (p.clubs[0] ?? null) : p.clubs;
        personRows.set(String(p.id), {
          givenName: p.given_name,
          familyName: p.family_name,
          club: club ?? null,
          // No account holds this roster row (ruling 264).
          guest: p.claimed_by_user_id === null,
        });
      }
    }

    return raws.map((e) => {
      const gp = oneGp(e.global_persons);
      const fallback = e.user_id ? (personRows.get(e.user_id) ?? null) : null;
      const clubs = fallback?.club ?? null;
      const persons = gp
        ? { id: gp.id, givenName: gp.given_name, familyName: gp.family_name, clubs }
        : fallback
          ? {
              id: e.user_id as string,
              givenName: fallback.givenName,
              familyName: fallback.familyName,
              clubs,
            }
          : null;
      return {
        id: e.id,
        status: e.status,
        waitlistPosition: e.position,
        enrolledAt: e.enrolled_at,
        // Event-scoped persons.id — the target for accept/refuse/promote/remove.
        personId: e.user_id,
        global_person_id: e.global_person_id,
        persons,
        // False when the roster row could not be read: nothing says "guest" then.
        guest: fallback?.guest ?? false,
        // When the person was ticked present (0259); who ticked stays private.
        checkedInAt: e.checked_in_at,
      };
    });
  }

  /**
   * Event id + the people a message to the Workshop reaches: one session's (the organiser's
   * roster, ruling 530) or every session's (the instructor's), never a cancelled session's (531,
   * 532). See `workshop-booked-people.ts`.
   */
  async getWorkshopEnrolleeRecipients(
    workshopId: string,
    sessionId?: string,
  ): Promise<{ eventId: string; personIds: string[] }> {
    const eventId = await this.resolveWorkshopEvent(workshopId);
    const personIds = await bookedPersonIds(
      this.supabase.service,
      sessionId ? { workshopId, sessionId } : { workshopIds: [workshopId] },
    );
    return { eventId, personIds };
  }

  // ── DTO mapping ────────────────────────────────────────────────────────────────

  /** A Workshop as its organiser reads it: the public view plus its own settings. */
  private organiserView(row: RawWorkshop, counts: Map<string, number>): WorkshopView {
    return {
      ...this.mapWorkshop(row, counts),
      autoCheckIn: row.auto_check_in === true,
      instructors: (row.workshop_instructors ?? []).map((i) => ({
        globalPersonId: i.global_person_id,
        displayName: i.display_name,
        hasDetails: Boolean(i.bio || i.affiliation || i.photo_url),
      })),
    };
  }

  private mapWorkshop(row: RawWorkshop, counts: Map<string, number>): WorkshopView {
    const capacity = row.capacity ?? null;
    return {
      id: row.id,
      slug: row.slug,
      title: row.title,
      shortDescription: row.short_description,
      prerequisites: row.prerequisites,
      descriptionMd: row.description_md,
      category: row.category,
      level: row.level,
      weapon: row.weapon,
      language: row.language,
      capacity,
      waitlistEnabled: row.waitlist_enabled,
      durationMinutes: row.duration_minutes,
      status: row.status ?? 'draft',
      sortOrder: row.sort_order ?? 0,
      color: row.color ?? null,
      coverImageUrl: row.cover_image_url ?? null,
      venueId: row.venue_id,
      venue: row.venues ?? null,
      eventTimezone: null,
      instructors: (row.workshop_instructors ?? []).map((i) => ({
        globalPersonId: i.global_person_id,
        displayName: i.display_name,
      })),
      viewerIsInstructor: false,
      sessions: sessionsInOrder(row).map((s) => ({
        id: s.id,
        startsAt: s.starts_at,
        endsAt: s.ends_at,
        locationLabel: s.location_label,
        venueId: s.venue_id,
        areaId: s.area_id,
        venue: s.venues ?? null,
        area: s.venue_areas ?? null,
        capacity,
        confirmedCount: counts.get(s.id) ?? 0,
        status: s.status,
      })),
    };
  }

  /**
   * One batched count query for all sessions across the given workshops. A read that failed is
   * an error: read as 0, every session showed all its seats free.
   */
  private async confirmedCountsForWorkshops(rows: RawWorkshop[]): Promise<Map<string, number>> {
    const sessionIds = rows.flatMap((r) => (r.workshop_sessions ?? []).map((s) => s.id));
    const counts = new Map<string, number>();
    if (sessionIds.length === 0) return counts;
    const { data, error } = await this.supabase.service
      .from('workshop_enrollments')
      .select('workshop_session_id')
      .in('workshop_session_id', sessionIds)
      .eq('status', 'confirmed');
    if (error) throw new Error(`The bookings of the sessions were not counted: ${error.message}`);
    for (const raw of data ?? []) {
      const sid = (raw as { workshop_session_id: string }).workshop_session_id;
      counts.set(sid, (counts.get(sid) ?? 0) + 1);
    }
    return counts;
  }

  // ── Workshop-only break blocks (separate store from event programme) ────────────

  /** The organiser's break bars — for any member of the Event's organisation (ruling 75). */
  async listEventWorkshopBreaks(eventId: string, userId: string): Promise<WorkshopBreakView[]> {
    await this.assertCanReadEvent(eventId, userId);
    return this.listWorkshopBreaks(eventId);
  }

  private async listWorkshopBreaks(eventId: string): Promise<WorkshopBreakView[]> {
    const { data, error } = await this.supabase.service
      .from('workshop_breaks')
      .select('id, event_id, day_index, start_time, end_time, label, color')
      .eq('event_id', eventId)
      .order('day_index', { ascending: true })
      .order('start_time', { ascending: true });
    if (error) throw databaseFailed('the read of workshop_breaks', error);
    return (data ?? []).map((raw) => {
      const b = raw as {
        id: string;
        day_index: number;
        start_time: string;
        end_time: string;
        label: string | null;
        color: string | null;
      };
      return {
        id: b.id,
        dayIndex: b.day_index,
        startTime: b.start_time,
        endTime: b.end_time,
        label: b.label,
        color: b.color ?? null,
      };
    });
  }

  /**
   * The same break bars, resolved by event SLUG and readable anonymously — the
   * public workshop schedule grid draws them full-width across its columns.
   *
   * Resolves through `resolveEventBySlug` (the resolver `listPublicWorkshops`
   * uses) and returns [] for an unknown slug rather than throwing, so a public
   * page degrades to "no breaks" instead of 500ing. Note `workshop_breaks` has
   * no status column: unlike workshops there is no publish gate, so a bar is
   * public from the moment the organizer saves it — once its Event is not a
   * draft (a draft answers an outsider as an unknown slug).
   */
  async listPublicWorkshopBreaks(
    eventSlug: string,
    reader: PublicReader,
  ): Promise<WorkshopBreakView[]> {
    const event = await this.resolveEventBySlug(eventSlug, reader);
    if (!event) return [];
    return this.listWorkshopBreaks(event.id);
  }

  async createWorkshopBreak(
    eventId: string,
    dto: {
      dayIndex?: number;
      startTime: string;
      endTime: string;
      label?: string | null;
      color?: string | null;
    },
    userId: string,
  ) {
    await this.assertCanManageEvent(eventId, userId);
    if (dto.endTime <= dto.startTime) {
      throw new BadRequestException('Break end time must be after the start time');
    }
    const placed = { ...dto, dayIndex: dto.dayIndex ?? 0 };
    await assertBreakInHours(this.supabase.service, eventId, placed);
    const { data, error } = await this.supabase.service
      .from('workshop_breaks')
      .insert({
        event_id: eventId,
        day_index: dto.dayIndex ?? 0,
        start_time: dto.startTime,
        end_time: dto.endTime,
        label: dto.label ?? null,
        color: dto.color ?? null,
      })
      .select('*')
      .single();
    if (error) throw databaseFailed('the write of workshop_breaks', error);
    return data;
  }

  async updateWorkshopBreak(
    breakId: string,
    dto: {
      dayIndex?: number;
      startTime?: string;
      endTime?: string;
      label?: string | null;
      color?: string | null;
    },
    userId: string,
  ) {
    const stored = await this.assertCanManageBreak(breakId, userId);
    const { event_id: eventId, day_index: dayIndex, start_time, end_time } = stored;
    const now = { dayIndex, startTime: start_time, endTime: end_time };
    const moved = {
      dayIndex: dto.dayIndex ?? now.dayIndex,
      startTime: dto.startTime ?? now.startTime,
      endTime: dto.endTime ?? now.endTime,
    };
    await assertBreakInHours(this.supabase.service, eventId, moved, now);
    const updates: Record<string, unknown> = {};
    if (dto.dayIndex !== undefined) updates['day_index'] = dto.dayIndex;
    if (dto.startTime !== undefined) updates['start_time'] = dto.startTime;
    if (dto.endTime !== undefined) updates['end_time'] = dto.endTime;
    if (dto.label !== undefined) updates['label'] = dto.label;
    if (dto.color !== undefined) updates['color'] = dto.color;
    const { data, error } = await this.supabase.service
      .from('workshop_breaks')
      .update(updates)
      .eq('id', breakId)
      .select('*')
      .single();
    if (error) throw databaseFailed('the write of workshop_breaks', error);
    return data;
  }

  async deleteWorkshopBreak(breakId: string, userId: string) {
    await this.assertCanManageBreak(breakId, userId);
    const { error } = await this.supabase.service
      .from('workshop_breaks')
      .delete()
      .eq('id', breakId);
    if (error) throw databaseFailed('the write of workshop_breaks', error);
  }

  /** The break as stored, for one who may manage its Event. */
  private async assertCanManageBreak(breakId: string, userId: string): Promise<StoredBreak> {
    const { data, error } = await this.supabase.service
      .from('workshop_breaks')
      .select('event_id, day_index, start_time, end_time')
      .eq('id', breakId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of workshop_breaks', error);
    if (!data) throw new NotFoundException(`Break ${breakId} not found`);
    const stored = data as StoredBreak;
    await this.assertCanManageEvent(stored.event_id, userId);
    return stored;
  }

  // ── Authorization helpers ───────────────────────────────────────────────────────

  /** The workshop's own Event. A failed read is not "not found": it throws. */
  private async resolveWorkshopEvent(workshopId: string): Promise<string> {
    const { data, error } = await this.supabase.service
      .from('workshops')
      .select('event_id')
      .eq('id', workshopId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of workshops', error);
    if (!data) throw new NotFoundException(`Workshop ${workshopId} not found`);
    return String((data as { event_id: string }).event_id);
  }

  private async assertCanManageEvent(eventId: string, userId: string): Promise<void> {
    await this.assertEventRole(eventId, userId, WORKSHOP_MANAGE_ROLE);
  }

  private async assertCanReadEvent(eventId: string, userId: string): Promise<void> {
    await this.assertEventRole(eventId, userId, 'read_only');
  }

  private async assertEventRole(
    eventId: string,
    userId: string,
    role: Parameters<OrganizationsService['assertOrgRole']>[2],
  ): Promise<void> {
    const { data: event, error: eventError } = await this.supabase.service
      .from('events')
      .select('organization_id')
      .eq('id', eventId)
      .maybeSingle();
    if (eventError) throw databaseFailed('the read of events', eventError);
    if (!event) throw new NotFoundException(`Event ${eventId} not found`);
    await this.orgs.assertOrgRole(
      String((event as { organization_id: string }).organization_id),
      userId,
      role,
    );
  }

  /** The session's Event, once the caller may manage it. */
  private async assertCanManageSession(sessionId: string, userId: string): Promise<string> {
    const { data: session, error: sessionError } = await this.supabase.service
      .from('workshop_sessions')
      .select('workshop_id')
      .eq('id', sessionId)
      .maybeSingle();
    if (sessionError) throw databaseFailed('the read of workshop_sessions', sessionError);
    if (!session) throw new NotFoundException(`Session ${sessionId} not found`);
    const eventId = await this.resolveWorkshopEvent(
      String((session as { workshop_id: string }).workshop_id),
    );
    await this.assertCanManageEvent(eventId, userId);
    return eventId;
  }

  // ── Instructor-scoped authorization ─────────────────────────────────────────────
  // Instructors manage their OWN workshops from the personal space, without an
  // org-membership role. These guards allow either an instructor of the specific
  // workshop OR an org workshop_lead+ (organizers retain full access).

  /** Global person id for a claimed auth user (null if unclaimed / anonymous). */
  private async resolveClaimedGlobalPersonId(userId: string): Promise<string | null> {
    if (!userId || userId === 'anonymous') return null;
    const { data, error } = await this.supabase.service
      .from('global_persons')
      .select('id')
      .eq('claimed_by_user_id', userId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of global_persons', error);
    return (data as { id: string } | null)?.id ?? null;
  }

  /**
   * The caller's profile, their account's or their roster row's, for the greyed button only. A
   * read that fails here (who the caller is, or their row) must not fail a public page over a hint:
   * the button stays live, the booking door still refuses a teacher's tap, and the failure is logged.
   */
  private async profileOfViewer(
    workshopId: string,
    read: () => Promise<string | null>,
  ): Promise<string | null> {
    try {
      return await read();
    } catch (cause) {
      this.logger.warn(
        `Workshop ${workshopId}: the caller's profile could not be read, the register button stays live: ${
          cause instanceof Error ? cause.message : String(cause)
        }`,
      );
      return null;
    }
  }

  /** The profile a roster row is linked to. A failed read throws: it is not "no profile". */
  private async globalPersonOfRosterRow(personId: string | null): Promise<string | null> {
    if (!personId) return null;
    const { data, error } = await this.supabase.service
      .from('persons')
      .select('global_person_id')
      .eq('id', personId)
      .maybeSingle();
    if (error) throw new Error(`Roster row ${personId} unreadable: ${error.message}`);
    return (data as { global_person_id: string | null } | null)?.global_person_id ?? null;
  }

  /** True when the claimed user is a listed instructor of this workshop. */
  private async isWorkshopInstructor(workshopId: string, userId: string): Promise<boolean> {
    const globalPersonId = await this.resolveClaimedGlobalPersonId(userId);
    if (!globalPersonId) return false;
    const { data, error } = await this.supabase.service
      .from('workshop_instructors')
      .select('id')
      .eq('workshop_id', workshopId)
      .eq('global_person_id', globalPersonId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of workshop_instructors', error);
    return Boolean(data);
  }

  /**
   * Who may write what a Workshop says about one of its instructors (ruling 558): that person,
   * for their own line, or an organiser of the Workshop's Event, for any line. True when the
   * caller IS that person. Decided before the line is read, so a stranger never learns who
   * teaches a draft Workshop.
   */
  async assertCanWriteInstructorLine(
    workshopId: string,
    globalPersonId: string,
    userId: string,
  ): Promise<boolean> {
    if ((await this.resolveClaimedGlobalPersonId(userId)) === globalPersonId) return true;
    await this.assertCanManageEvent(await this.resolveWorkshopEvent(workshopId), userId);
    return false;
  }

  async assertCanManageWorkshopAsInstructorOrLead(
    workshopId: string,
    userId: string,
  ): Promise<void> {
    if (await this.isWorkshopInstructor(workshopId, userId)) return;
    await this.assertCanManageEvent(await this.resolveWorkshopEvent(workshopId), userId);
  }

  async assertCanManageSessionAsInstructorOrLead(sessionId: string, userId: string): Promise<void> {
    const { data: session, error: sessionError } = await this.supabase.service
      .from('workshop_sessions')
      .select('workshop_id')
      .eq('id', sessionId)
      .maybeSingle();
    if (sessionError) throw databaseFailed('the read of workshop_sessions', sessionError);
    if (!session) throw new NotFoundException(`Session ${sessionId} not found`);
    await this.assertCanManageWorkshopAsInstructorOrLead(
      String((session as { workshop_id: string }).workshop_id),
      userId,
    );
  }

  // ── Cross-org guards ─────────────────────────────────────────────────────────

  private async assertVenueBelongsToEventsOrg(venueId: string, eventId: string): Promise<void> {
    const { data: venue, error: venueError } = await this.supabase.service
      .from('venues')
      .select('organization_id')
      .eq('id', venueId)
      .maybeSingle();
    if (venueError) throw databaseFailed('the read of venues', venueError);
    if (!venue) throw new BadRequestException(`Venue ${venueId} not found`);
    const { data: event, error: eventError } = await this.supabase.service
      .from('events')
      .select('organization_id')
      .eq('id', eventId)
      .maybeSingle();
    if (eventError) throw databaseFailed('the read of events', eventError);
    if (!event) throw new BadRequestException(`Event ${eventId} not found`);
    if (
      String((venue as Record<string, unknown>)['organization_id']) !==
      String((event as Record<string, unknown>)['organization_id'])
    ) {
      throw new BadRequestException(
        'Venue belongs to a different organization than the workshop event',
      );
    }
  }

  /**
   * The place an edit gives a session must be the Event's club's own, as on
   * create (ruling 80): the Event's public venue list shows whatever venue a
   * session names. An area sent alone is checked against the session's venue.
   */
  private async assertSessionPlace(
    sessionId: string,
    eventId: string,
    dto: Partial<CreateSessionDto>,
  ): Promise<void> {
    if (dto.venueId) await this.assertVenueBelongsToEventsOrg(dto.venueId, eventId);
    if (!dto.areaId) return;
    let venueId = dto.venueId ?? null;
    if (dto.venueId === undefined) {
      const { data, error } = await this.supabase.service
        .from('workshop_sessions')
        .select('venue_id')
        .eq('id', sessionId)
        .maybeSingle();
      if (error) throw databaseFailed('the read of workshop_sessions', error);
      venueId = (data as { venue_id: string | null } | null)?.venue_id ?? null;
    }
    await this.assertAreaBelongsToVenue(dto.areaId, venueId, eventId);
  }

  /**
   * An area must sit in the session's venue; with no venue, its own venue must
   * be the Event's club's, or any club's area could be named.
   */
  private async assertAreaBelongsToVenue(
    areaId: string,
    venueId: string | null,
    eventId: string,
  ): Promise<void> {
    const { data: area, error: areaError } = await this.supabase.service
      .from('venue_areas')
      .select('venue_id')
      .eq('id', areaId)
      .maybeSingle();
    if (areaError) throw databaseFailed('the read of venue_areas', areaError);
    if (!area) throw new BadRequestException(`Area ${areaId} not found`);
    const areaVenueId = String((area as Record<string, unknown>)['venue_id']);
    if (!venueId) {
      await this.assertVenueBelongsToEventsOrg(areaVenueId, eventId);
    } else if (areaVenueId !== venueId) {
      throw new BadRequestException('Area does not belong to the selected venue');
    }
  }
}
