'use client';

/**
 * Workshop admin — T-804
 * Route: /org/[slug]/events/[eventId]/workshops
 *
 * AC:
 *   ✓ Create/edit workshops
 *   ✓ Roster view: confirmed + waitlisted, promote/remove actions
 *   ✓ Cancel session stub (notification via T-1201 when available)
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { EventCrumb, OrgCrumb } from '@/components/Crumbs';
import { ReadFailed } from '@/components/ReadFailed';
import { useWeaponOptions } from '@/hooks/useWeaponOptions';
import { nextSlugFromName } from './slug-from-name';
import {
  applySessionEdits,
  blankLine,
  linesOf,
  removedSessions,
  sessionEdits,
  takeList,
  type ExistingSession,
  type SessionLine,
} from './session-edits';
import { sessionLinesRefusal } from './session-lines-refusal';
import { profilesOf, takeTicks } from './instructor-ticks';
import { WorkshopSessionsField } from './WorkshopSessionsField';
import { sessionPlaceLabel, sessionTimeRange } from './workshop-row-sessions';
import { calendarHours, eachDay, formatDayLabel, isCancelledSession } from '@myclash/schedule-core';
import { localeToBcp47 } from '@myclash/time';
import {
  DataTable,
  DataTableCell,
  DataTableHead,
  DataTableRow,
  Modal,
  TournamentColorDot,
  accentClassFor,
  fuzzyMatch,
  useConfirm,
  useToast,
  useSortableList,
  statusPillClass,
  workshopStatusSemantic,
  statusLabel,
  NameButton,
  RowActionButton,
} from '@myclash/ui';
import { TOURNAMENT_COLORS } from '@myclash/types/word-keys';
import { WorkshopScheduleBoard, type WorkshopBreak } from './WorkshopScheduleBoard';
import { newBreakTimes } from './new-break-times';
import { useDayHours } from './use-day-hours';
import { dayToExtend, type DayToExtend } from '../schedule/day-hours-refusal';
import { RefusalBanner } from '../schedule/RefusalBanner';
import { useInstructorClashes } from './use-instructor-clashes';
import { changedFields, workshopFields, type WorkshopBoxes } from './workshop-fields';
import { WorkshopTextFields } from './WorkshopTextFields';
import { sessionDeleteQuestion } from './session-delete-question';
import { instructorUntickQuestion } from './instructor-untick-question';
import { InstructorDetailsPanel } from './InstructorDetailsPanel';
import {
  nextOnWaitlist,
  overCapacityQuestion,
  removeQuestion,
  tooFewSeatsQuestion,
} from './seat-questions';
import { workshopDeleteQuestion, workshopDeleteRefusal } from './workshop-delete';
import { WorkshopLogoField } from './WorkshopLogoField';
import { WorkshopsTableHeader } from './WorkshopsTableHeader';
import {
  deriveWorkshopFilterOptions,
  isWorkshopFilterActive,
  workshopMatchesFilter,
  workshopSearchHaystack,
  workshopSortValue,
} from './filter-workshops';
import { rosterRequests } from './roster-requests';
import { RosterAddPerson } from './RosterAddPerson';
import { SelfJoinCard } from './SelfJoinCard';
import { RosterCheckIn } from './RosterCheckIn';
import { RosterMessage } from './RosterMessage';
import { RosterSheetActions } from './RosterSheetActions';
import { RosterName } from './RosterName';
import { useWorkshopListFilters } from './useWorkshopListFilters';
import { useEventStatus } from '../_hooks/useEventStatus';
import { Time24Input } from '@/components/Time24Input';
import { useI18n, type Translator } from '@myclash/next-i18n/client';
import { apiRequest, failureCode, failureMessage, type ApiFailure } from '@myclash/api-client';
import { PROFILE_NOT_LIVE_CODE } from '@myclash/types/profile-not-live';
import { slugCharacters, slugFromName } from '@myclash/types';
import { getPublicApiUrl } from '@/lib/api-url';

interface NamedRef {
  id: string;
  name: string;
}

interface WorkshopSessionView {
  id: string;
  startsAt: string | null;
  endsAt: string | null;
  locationLabel: string | null;
  venueId: string | null;
  areaId: string | null;
  venue: NamedRef | null;
  area: NamedRef | null;
  capacity: number | null;
  confirmedCount: number;
  status: string | null;
}

interface Workshop {
  id: string;
  slug: string;
  title: string;
  /** In the list payload, so the form fills them at once (ruling 557). */
  shortDescription: string | null;
  prerequisites: string | null;
  category: string | null;
  level: string | null;
  /** Weapon/discipline (free text), like tournaments. */
  weapon: string | null;
  language: string | null;
  capacity: number | null;
  durationMinutes: number | null;
  status: string;
  /** Optional identity color (ColorToken string), like tournaments. */
  color: string | null;
  /** Workshop logo (square) public URL, or null. */
  coverImageUrl: string | null;
  // Workshop-level default venue. Sessions inherit this when the
  // operator schedules — they can still override via the session
  // Venue picker.
  venueId: string | null;
  venue: NamedRef | null;
  /** The front desk ticks this Workshop's people on the day they arrive (rulings 540, 543). */
  autoCheckIn?: boolean;
  /** Off: a full session takes no more bookings (0280). */
  waitlistEnabled: boolean;
  /** `hasDetails`: this Workshop says something of its own about them (2.6b). */
  instructors: Array<{ globalPersonId: string | null; displayName: string; hasDetails?: boolean }>;
  sessions: WorkshopSessionView[];
}

interface EventVenue {
  id: string;
  name: string;
  hosts_workshop: boolean;
  venue_areas: Array<{ id: string; name: string }> | null;
}

interface GlobalPersonResult {
  id: string;
  display_name: string;
}

interface RosterEntry {
  id: string;
  /** A refusal stays on the roster, so the person cannot book again (ruling 538 labels it). */
  status: 'confirmed' | 'waitlisted' | 'refused';
  waitlistPosition: number | null;
  enrolledAt: string;
  /** The booking's roster row: what the roster's requests name (`roster-requests.ts`). */
  personId: string;
  global_person_id?: string | null;
  /** No account holds the booking's roster row (ruling 264). */
  guest: boolean;
  /** When the person was ticked present in this session (rulings 539-547). */
  checkedInAt?: string | null;
  persons: {
    id: string;
    givenName: string;
    familyName: string;
    clubs: { name: string } | null;
  } | null;
}

/** A roster badge's colours, by the booking's state. */
const BADGE_TONE: Record<RosterEntry['status'], string> = {
  confirmed: 'bg-success/10 text-success',
  waitlisted: 'bg-warning/10 text-warning',
  refused: 'bg-danger/10 text-danger',
};

const EMPTY_BOXES: WorkshopBoxes = {
  title: '',
  category: '',
  level: '',
  weapon: '',
  language: 'fr',
  capacity: 20,
  durationMinutes: '',
  description: '',
  /** The catalogue line and what to know or bring (557): a blank box clears it. */
  shortDescription: '',
  prerequisites: '',
  venueId: '',
  color: '',
  status: 'draft',
  /** Off by default (543). */
  autoCheckIn: false,
  /** On by default (0280). */
  waitlistEnabled: true,
};
const EMPTY_FORM = {
  ...EMPTY_BOXES,
  slug: '',
  /** The fields as stored: an edit sends only what changed (two writers). */
  stored: workshopFields(EMPTY_BOXES),
  /** One line per session (rulings 515, 524). */
  sessions: [blankLine('')] as SessionLine[],
  /** The line of each session as last taken from the list: one with no line now was removed by its ✕. */
  shown: [] as SessionLine[],
  /** The Workshop as the list last gave it to this form. */
  taken: null as Workshop | null,
  instructorIds: [] as string[],
};

/** A stored Workshop in the boxes of its form. The list has no description: it is read after. */
const boxesOf = (w: Workshop): WorkshopBoxes => ({
  title: w.title,
  category: w.category ?? '',
  level: w.level ?? '',
  weapon: w.weapon ?? '',
  language: w.language ?? 'fr',
  capacity: w.capacity ?? '',
  durationMinutes: w.durationMinutes ?? '',
  description: '',
  shortDescription: w.shortDescription ?? '',
  prerequisites: w.prerequisites ?? '',
  venueId: w.venueId ?? '',
  color: w.color ?? '',
  status: w.status,
  autoCheckIn: w.autoCheckIn === true,
  waitlistEnabled: w.waitlistEnabled,
});

/** The capacity box: empty is no limit, and a Workshop has one seat at least. */
const capacityTyped = (typed: string): number | '' => {
  const seats = parseInt(typed, 10);
  return Number.isNaN(seats) ? '' : Math.max(1, seats);
};

/** The person of a booking, or 'Unknown' when their roster row was deleted. */
const nameOf = (person: RosterEntry['persons'], t: Translator): string =>
  person ? `${person.givenName} ${person.familyName}` : t('organizer.workshopsPage.unknownPerson');

export default function WorkshopsAdminPage() {
  const params = useParams<{ slug: string; eventId: string }>();
  const { slug, eventId } = params;
  const apiUrl = getPublicApiUrl();
  const { confirm, confirmDialog } = useConfirm();
  // New here. Ten writes on this page had NO success check at all — the board
  // writes especially, where a refusal just made the card snap back on the
  // next refresh with nothing said.
  const toast = useToast();
  const { t, locale } = useI18n();
  // An archived Event takes no save from this page but the roster's "Link" (ruling 377).
  const { isReadOnly } = useEventStatus(eventId);

  const [workshops, setWorkshops] = useState<Workshop[]>([]);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const readAgain = () => setRefreshKey((k) => k + 1);

  // Event days + timezone (for the schedule fields + board, resolved in event tz).
  const [eventDays, setEventDays] = useState<string[]>([]);
  const [eventTz, setEventTz] = useState<string>('Europe/Paris');
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      // Silent: the day picker just stays empty.
      const r = await apiRequest<{
        start_date: string;
        end_date?: string | null;
        timezone?: string | null;
      }>(apiUrl, `/api/v1/events/${eventId}`);
      if (!r.ok || cancelled) return;
      setEventDays(eachDay(r.data.start_date, r.data.end_date ?? null));
      if (r.data.timezone) setEventTz(r.data.timezone);
    })();
    return () => {
      cancelled = true;
    };
  }, [apiUrl, eventId]);

  // Event-tagged instructors (event_instructors) for the workshop picker.
  // Null until read.
  const [eventInstructors, setEventInstructors] = useState<Array<{
    personId: string;
    displayName: string;
  }> | null>(null);
  const [instructorsError, setInstructorsError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const r = await apiRequest<Array<{ personId: string; displayName: string }>>(
        apiUrl,
        `/api/v1/events/${eventId}/instructors`,
      );
      if (cancelled) return;
      if (r.ok) setEventInstructors(r.data);
      setInstructorsError(
        r.ok ? null : failureMessage(r, t, t('organizer.workshopsPage.instructorsUnread')),
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [apiUrl, eventId, refreshKey, t]);

  // Weapon options for the workshop editor — the active shared weapon_catalog
  // (same strict source as tournaments). The stored value must be a catalog
  // entry; the API rejects anything else.
  const weaponOptions = useWeaponOptions();

  // Create / edit modal. `editingId` null → create, else editing that workshop.
  const [showCreate, setShowCreate] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formSaving, setFormSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Workshop logo staging. The workshop may not exist yet (create path),
  // so we hold the baked PNG blob and POST it to /workshops/:id/logo
  // after the create/patch resolves the id — mirroring the deferred
  // session + instructor writes below. `logoRemoved` clears an existing
  // logo on save; `existingLogoUrl` is the currently-saved logo (edit).
  const [logoBlob, setLogoBlob] = useState<Blob | null>(null);
  const [logoPreview, setLogoPreview] = useState<string | null>(null);
  const [existingLogoUrl, setExistingLogoUrl] = useState<string | null>(null);
  const [logoRemoved, setLogoRemoved] = useState(false);

  const WORKSHOP_LOGO_MAX_BYTES = 15 * 1024 * 1024;

  function resetLogoState() {
    setLogoBlob(null);
    setLogoPreview((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setExistingLogoUrl(null);
    setLogoRemoved(false);
  }

  function stageLogo(blob: Blob, previewUrl: string) {
    setLogoPreview((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return previewUrl;
    });
    setLogoBlob(blob);
    setLogoRemoved(false);
  }

  function clearLogo() {
    setLogoPreview((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setLogoBlob(null);
    // Only mark a server-side removal when there was a saved logo.
    setLogoRemoved(Boolean(existingLogoUrl));
    setExistingLogoUrl(null);
  }

  // Which opening of the form is on screen: a description read for an earlier one is dropped.
  const formOpening = useRef(0);

  function openCreate() {
    formOpening.current += 1;
    setEditingId(null);
    setForm(EMPTY_FORM);
    setFormError(null);
    resetLogoState();
    setShowCreate(true);
  }

  function openEdit(w: Workshop) {
    setEditingId(w.id);
    resetLogoState();
    setExistingLogoUrl(w.coverImageUrl ?? null);
    const opening = (formOpening.current += 1);
    const boxes = boxesOf(w);
    setForm({
      ...boxes,
      slug: w.slug,
      stored: workshopFields(boxes),
      sessions: linesOf(w.sessions, eventTz, w.venueId ?? ''),
      shown: linesOf(w.sessions, eventTz, ''),
      taken: w,
      instructorIds: profilesOf(w),
    });
    setFormError(null);
    setShowCreate(true);
    // Enrich with the long description (not present in the list payload).
    void (async () => {
      // Not read: a box left blank is not sent, and the form says that words typed replace the
      // description it could not show.
      const r = await apiRequest<{ descriptionMd?: string | null }>(
        apiUrl,
        `/api/v1/workshops/${w.id}`,
      );
      if (opening !== formOpening.current) return;
      if (!r.ok) {
        setFormError(t('organizer.workshopsPage.descriptionUnread'));
        return;
      }
      const description = r.data.descriptionMd ?? '';
      setForm((f) => ({
        ...f,
        // Typed before the answer: the organiser's words stay in the box.
        description: f.description || description,
        stored: { ...f.stored, descriptionMd: description.trim() || null },
      }));
    })();
  }

  // The Workshop in the form, as last read: its saved instructors have a details button (564).
  const editingWorkshop = editingId ? workshops.find((w) => w.id === editingId) : undefined;
  const formDuration = form.durationMinutes ? Number(form.durationMinutes) : null;
  // A refused save reads the list again under the open form: what a colleague did since is shown at
  // once (the "adjust state during render" pattern).
  if (editingWorkshop && editingWorkshop !== form.taken) {
    const wasListed = (form.taken?.sessions ?? []).map((s) => s.id);
    setForm((f) => ({
      ...f,
      ...takeList(f, wasListed, linesOf(editingWorkshop.sessions, eventTz, ''), {
        tz: eventTz,
        durationMinutes: formDuration,
        venueId: f.venueId,
      }),
      instructorIds: takeTicks(
        f.instructorIds,
        profilesOf(form.taken),
        profilesOf(editingWorkshop),
      ),
      taken: editingWorkshop,
    }));
  }
  // The instructor whose details for this Workshop are open (564), over the Workshop's form.
  const [detailsFor, setDetailsFor] = useState<{
    globalPersonId: string;
    displayName: string;
  } | null>(null);

  function closeModal() {
    formOpening.current += 1;
    setShowCreate(false);
    setEditingId(null);
    setDetailsFor(null);
    setForm(EMPTY_FORM);
    setFormError(null);
    resetLogoState();
  }

  // Roster modal
  const [rosterSession, setRosterSession] = useState<string | null>(null);
  // A cancelled session's roster promotes nobody (ruling 526; the server refuses it too).
  const rosterCancelled = workshops.some((w) =>
    w.sessions.some((s) => s.id === rosterSession && isCancelledSession(s)),
  );
  const rosterWorkshop = workshops.find((w) => w.sessions.some((s) => s.id === rosterSession));
  const rosterSessionRow = rosterWorkshop?.sessions.find((s) => s.id === rosterSession);
  const [roster, setRoster] = useState<RosterEntry[]>([]);
  /**
   * The roster reads, one owner. `seq` numbers each read: only the last one asked lands, so a
   * slow answer (another session's, or an older read of this one) is dropped. `of` is the session
   * whose list is on screen, null once the dialog closes. Refs, not state: a Promote's answer
   * re-reads from the render that sent it, whose state is old.
   */
  const rosterRead = useRef<{ seq: number; of: string | null }>({ seq: 0, of: null });
  const closeRoster = () => {
    rosterRead.current.of = null;
    setRosterSession(null);
  };
  // Who a message from the roster reaches: seats and waiting list, as the server counts them.
  const rosterBooked = roster.filter(
    (e) => e.status === 'confirmed' || e.status === 'waitlisted',
  ).length;
  const [rosterLoading, setRosterLoading] = useState(false);
  const [rosterError, setRosterError] = useState<string | null>(null);
  const [linkingEnrollmentId, setLinkingEnrollmentId] = useState<string | null>(null);
  const [gpSearch, setGpSearch] = useState('');
  const [gpResults, setGpResults] = useState<GlobalPersonResult[]>([]);
  /** The row whose profile is searched, or none. Each search starts empty: left with the person of
   *  another row in it, one press linked that person to this row's booking. */
  function searchProfileOf(enrollmentId: string | null) {
    setLinkingEnrollmentId(enrollmentId);
    setGpSearch('');
    setGpResults([]);
  }

  // Session create modal
  // Org venues for the workshop + session venue pickers. Source is
  // the org-level catalogue so a freshly-added org venue is pickable
  // immediately, even before any session here uses it. Filtered to
  // workshop-capable venues only. Null until read.
  const [venues, setVenues] = useState<EventVenue[] | null>(null);
  const [venuesError, setVenuesError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const orgRes = await apiRequest<{ id: string }>(
        apiUrl,
        `/api/v1/organizations/slug/${encodeURIComponent(slug)}`,
      );
      const venuesRes = orgRes.ok
        ? await apiRequest<EventVenue[]>(apiUrl, `/api/v1/organizations/${orgRes.data.id}/venues`)
        : orgRes;
      if (cancelled) return;
      if (venuesRes.ok) setVenues(venuesRes.data.filter((v) => v.hosts_workshop));
      setVenuesError(
        venuesRes.ok
          ? null
          : failureMessage(venuesRes, t, t('organizer.workshopsPage.venuesUnread')),
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [apiUrl, slug, refreshKey, t]);

  // ── Fetch workshops ────────────────────────────────────────────────────────────

  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<Workshop[]>(apiUrl, `/api/v1/events/${eventId}/workshops`, {
      signal: controller.signal,
    }).then((r) => {
      setLoading(false);
      if (r.ok) {
        setWorkshops(r.data);
        setListError(null);
        return;
      }
      // No message is the unmount, or the refresh that replaced this read.
      const message = failureMessage(r, t, t('organizer.workshopsPage.listUnread'));
      if (message) setListError(message);
    });
    return () => controller.abort();
  }, [eventId, apiUrl, refreshKey, t]);

  // ── Create workshop ────────────────────────────────────────────────────────────

  /**
   * Send the form's sessions of `workshopId` (rulings 515, 524, 525). A refused call keeps the
   * form open with what was created so far: the ids are written into the lines, so a second save
   * does not create them again. Answers whether every call landed.
   */
  async function saveSessions(workshopId: string, existing: ExistingSession[]): Promise<boolean> {
    const calls = sessionEdits(form.sessions, existing, eventTz, formDuration, form.venueId);
    const done = await applySessionEdits(calls, form.sessions, async (call) => {
      const r =
        call.method === 'POST'
          ? await apiRequest<{ id: string }>(apiUrl, `/api/v1/workshops/${workshopId}/sessions`, {
              method: 'POST',
              body: call.body,
            })
          : await apiRequest<{ id: string }>(
              apiUrl,
              `/api/v1/workshop-sessions/${call.sessionId}`,
              {
                method: call.method,
                ...(call.method === 'PATCH' ? { body: call.body } : {}),
              },
            );
      return r.ok ? { ok: true, id: r.data?.id } : { ok: false, failure: r };
    });
    // The ids of the sessions just made: a later refusal (the logo) keeps the form open on them.
    // All from the form as it was sent: what the list brought meanwhile is not in these lines, so it
    // is not marked as shown nor taken either, and is taken again.
    const made = done.lines.filter((l) => l.id && !form.shown.some((s) => s.id === l.id));
    const shown = [...form.shown, ...made];
    setForm((f) => ({ ...f, sessions: done.lines, shown, taken: form.taken }));
    if (!done.failure) return true;
    const message = failureMessage(done.failure, t, t('admin.common.saveFailed'));
    if (message) setFormError(message);
    setRefreshKey((k) => k + 1);
    return false;
  }

  // POST the staged (cropped) logo blob after the workshop id exists.
  // Throws on failure so the caller surfaces the error and keeps the
  // modal open for a retry (the workshop itself is already saved).
  async function uploadStagedLogo(workshopId: string) {
    if (!logoBlob) return;
    const fd = new FormData();
    fd.append('file', new File([logoBlob], 'logo.png', { type: 'image/png' }));
    const r = await apiRequest(apiUrl, `/api/v1/workshops/${workshopId}/logo`, {
      method: 'POST',
      body: fd,
    });
    if (!r.ok) {
      // Still throws: the caller keeps the modal open for a retry because the
      // workshop itself is already saved. No signal here, so the abort
      // `failureMessage` answers null for cannot arrive.
      const reason = t('admin.common.saveFailed');
      // The Workshop and its sessions are saved: a second save edits them, it makes no second one.
      setEditingId(workshopId);
      setRefreshKey((k) => k + 1);
      throw new Error(failureMessage(r, t, reason) ?? reason);
    }
  }

  /**
   * Deleting a session deletes its bookings with it: ask first when it holds any.
   * The roster is read now, because the list on this page is as old as its last
   * load and a fighter may have booked since.
   */
  async function mayDeleteSession(sessionId: string): Promise<boolean> {
    const workshop = workshops.find((w) => w.sessions.some((s) => s.id === sessionId));
    const roster = await apiRequest<RosterEntry[]>(
      apiUrl,
      `/api/v1/workshop-sessions/${sessionId}/roster`,
    );
    const booked = roster.ok
      ? roster.data.filter((e) => e.status === 'confirmed' || e.status === 'waitlisted').length
      : null;
    const cancelled = workshop?.sessions.some((s) => s.id === sessionId && isCancelledSession(s));
    const question = sessionDeleteQuestion(workshop?.title ?? '', booked, t, cancelled);
    return !question || confirm(question);
  }

  /**
   * Unticking an instructor deletes what this Workshop says about them (561): ask first when it
   * says anything. The Workshop is read now: the instructor may have written theirs from their own
   * page since this list loaded. A read that fails asks about every instructor unticked.
   */
  async function mayUntickInstructors(workshop: Workshop, kept: readonly string[]) {
    const unticked = workshop.instructors.filter(
      (i) => i.globalPersonId && !kept.includes(i.globalPersonId),
    );
    if (unticked.length === 0) return true;
    const read = await apiRequest<Workshop>(apiUrl, `/api/v1/workshops/${workshop.id}`);
    const names = unticked
      .filter(
        (i) =>
          !read.ok ||
          read.data.instructors.some(
            (line) => line.globalPersonId === i.globalPersonId && line.hasDetails,
          ),
      )
      .map((i) => i.displayName);
    const question = instructorUntickQuestion(names, t);
    return !question || confirm(question);
  }

  /** A refused instructor change keeps the form open and says why; the Workshop is saved. */
  function instructorRefused(failure: ApiFailure) {
    const message = failureMessage(failure, t, t('admin.common.saveFailed'));
    if (message) setFormError(message);
    setRefreshKey((k) => k + 1);
  }

  /** What this save sent is now stored: a later save of the still-open form compares against it
   *  (a refused session keeps it open), so a box emptied then is sent. A logo removed is removed
   *  once: asked again, it would take the one a colleague uploaded since. */
  function fieldsStored() {
    setLogoRemoved(false);
    const stored = workshopFields(form);
    setForm((f) => ({ ...f, stored }));
  }

  async function handleSubmit() {
    if (!form.title.trim() || !slugFromName(form.slug)) {
      setFormError(t('admin.common.titleAndSlugRequired'));
      return;
    }
    const current = editingId ? workshops.find((w) => w.id === editingId) : undefined;
    const storedSessions = current?.sessions ?? [];
    const incomplete = sessionLinesRefusal(form.sessions, storedSessions, eventTz, formDuration, t);
    if (incomplete) {
      setFormError(incomplete);
      return;
    }
    setFormSaving(true);
    setFormError(null);

    try {
      // A session whose line was removed is deleted with its bookings: each is asked about before
      // anything is sent, and inside the saving state, so the Escape that answers the question does
      // not close the form behind it too.
      for (const dropped of removedSessions(form.sessions, storedSessions)) {
        if (!(await mayDeleteSession(dropped.id))) return;
      }
      if (current && !(await mayUntickInstructors(current, form.instructorIds))) return;
      const { capacity } = changedFields(form.stored, workshopFields(form));
      const tooFew =
        current && capacity ? tooFewSeatsQuestion(capacity, current.sessions, t) : null;
      if (tooFew && !(await confirm(tooFew))) return;
      if (editingId) {
        const patchRes = await apiRequest(apiUrl, `/api/v1/workshops/${editingId}`, {
          method: 'PATCH',
          body: {
            ...changedFields(form.stored, workshopFields(form)),
            // Clear a saved logo when the operator removed it. Setting a
            // new logo goes through the dedicated upload endpoint below.
            ...(logoRemoved ? { coverImageUrl: null } : {}),
          },
        });
        if (!patchRes.ok) {
          const message = failureMessage(patchRes, t, t('admin.common.saveFailed'));
          if (message) setFormError(message);
          return;
        }
        fieldsStored();

        // Reconcile instructors against the chosen set.
        const currentIds = new Set(
          (current?.instructors ?? [])
            .map((i) => i.globalPersonId)
            .filter((x): x is string => Boolean(x)),
        );
        const nextIds = new Set(form.instructorIds);
        for (const id of nextIds) {
          if (!currentIds.has(id)) {
            const added = await apiRequest(apiUrl, `/api/v1/workshops/${editingId}/instructors`, {
              method: 'POST',
              body: { globalPersonId: id },
            });
            if (!added.ok) return instructorRefused(added);
          }
        }
        for (const id of currentIds) {
          if (!nextIds.has(id)) {
            const removed = await apiRequest(
              apiUrl,
              `/api/v1/workshops/${editingId}/instructors/${id}`,
              { method: 'DELETE' },
            );
            if (!removed.ok) return instructorRefused(removed);
          }
        }

        // Sessions: a refusal keeps the form open, the Workshop itself is saved.
        if (!(await saveSessions(editingId, storedSessions))) return;

        await uploadStagedLogo(editingId);

        closeModal();
        setRefreshKey((k) => k + 1);
        return;
      }

      // ── Create path ──
      const r = await apiRequest<{ id: string }>(apiUrl, `/api/v1/events/${eventId}/workshops`, {
        method: 'POST',
        body: {
          ...workshopFields(form),
          // A link name typed in the box may still end in a hyphen ("sabre-").
          slug: slugFromName(form.slug),
        },
      });
      if (!r.ok) {
        // A slug already used on this event is refused by name — and it is the
        // most common thing to get wrong on this form.
        const message = failureMessage(r, t, t('admin.common.createFailed'));
        if (message) setFormError(message);
        return;
      }
      const created = r.data;
      fieldsStored();

      for (const globalPersonId of form.instructorIds) {
        const added = await apiRequest(apiUrl, `/api/v1/workshops/${created.id}/instructors`, {
          method: 'POST',
          body: { globalPersonId },
        });
        if (!added.ok) {
          setEditingId(created.id);
          return instructorRefused(added);
        }
      }

      // A refused session leaves the Workshop created: the form turns to editing it, so a second
      // save sends the sessions left, not a second Workshop (its slug would be refused).
      if (!(await saveSessions(created.id, []))) {
        setEditingId(created.id);
        return;
      }

      await uploadStagedLogo(created.id);

      closeModal();
      setRefreshKey((k) => k + 1);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : t('admin.common.saveFailed'));
    } finally {
      setFormSaving(false);
    }
  }

  async function changeStatus(w: Workshop, next: string) {
    if (next === w.status) return;
    const r = await apiRequest(apiUrl, `/api/v1/workshops/${w.id}`, {
      method: 'PATCH',
      body: { status: next },
    });
    if (!r.ok) {
      const message = failureMessage(r, t, t('admin.common.saveFailed'));
      if (message) toast.error(message);
      return;
    }
    setRefreshKey((k) => k + 1);
  }

  // ── Roster ────────────────────────────────────────────────────────────────────

  async function openRoster(sessionId: string) {
    // Another session's list must not stand in for this one's when the read fails: its names
    // would show under this session, and its count would head this session's message.
    if (rosterRead.current.of !== sessionId) setRoster([]);
    const read = ++rosterRead.current.seq;
    rosterRead.current.of = sessionId;
    setRosterSession(sessionId);
    setRosterLoading(true);
    const r = await apiRequest<RosterEntry[]>(
      apiUrl,
      `/api/v1/workshop-sessions/${sessionId}/roster`,
    );
    if (rosterRead.current.seq !== read) return;
    if (r.ok) setRoster(r.data);
    setRosterError(r.ok ? null : failureMessage(r, t, t('organizer.workshopsPage.rosterUnread')));
    setRosterLoading(false);
  }

  /**
   * The roster read again after a write, only while the dialog still shows that session: a slow
   * answer to a Remove reopened a roster the organiser had closed, or switched it back.
   */
  async function rereadRoster(sessionId: string) {
    if (rosterRead.current.of === sessionId) await openRoster(sessionId);
  }

  async function handlePromote(sessionId: string, entry: RosterEntry) {
    const { path, method } = rosterRequests(sessionId, entry).promote;
    let r = await apiRequest(apiUrl, path, { method });
    // A full session: the server says so with its own count, and the organiser may add a seat.
    const question = r.ok ? null : overCapacityQuestion(r, nameOf(entry.persons, t), t);
    if (question) {
      if (!(await confirm(question))) return;
      r = await apiRequest(apiUrl, `${path}?overCapacity=true`, { method });
    }
    if (!r.ok) {
      const message = failureMessage(r, t, t('admin.common.promoteFailed'));
      if (message) toast.error(message);
      return;
    }
    await rereadRoster(sessionId);
  }

  // Delete the Workshop being edited: one nobody is booked on (operator ruling, 2026-11-09).
  async function handleDeleteWorkshop() {
    const workshop = workshops.find((w) => w.id === editingId);
    if (!workshop || !(await confirm(workshopDeleteQuestion(workshop.title, t)))) return;
    const r = await apiRequest(apiUrl, `/api/v1/workshops/${workshop.id}`, { method: 'DELETE' });
    if (!r.ok) {
      const message = workshopDeleteRefusal(r, t);
      if (message) toast.error(message);
      return;
    }
    closeModal();
    setRefreshKey((k) => k + 1);
  }

  async function handleRemove(sessionId: string, entry: RosterEntry) {
    const next = nextOnWaitlist(entry, roster);
    const question = removeQuestion(nameOf(entry.persons, t), next && nameOf(next.persons, t), t);
    if (!(await confirm(question))) return;
    const { path, method } = rosterRequests(sessionId, entry).remove;
    const r = await apiRequest(apiUrl, path, { method });
    if (!r.ok) {
      const message = failureMessage(r, t, t('admin.common.removeFailed'));
      if (message) toast.error(message);
      return;
    }
    await rereadRoster(sessionId);
  }

  // ── Global person search for enrollment linking ────────────────────────────

  useEffect(() => {
    if (gpSearch.trim().length < 2) {
      const timer = setTimeout(() => setGpResults([]), 0);
      return () => clearTimeout(timer);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      // NOT behaviour-preserving, and that is the point: this one sent NO
      // credentials at all. `/global-persons` refuses an anonymous caller
      // outright, so on a cross-origin API base URL the person picker returned
      // nothing and said nothing — same-origin it worked only because the
      // cookie rides along by default. The seam always sends them.
      void apiRequest<GlobalPersonResult[]>(
        apiUrl,
        `/api/v1/global-persons?q=${encodeURIComponent(gpSearch)}`,
        { signal: controller.signal },
      ).then((r) => {
        if (r.ok) setGpResults(r.data);
      });
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [gpSearch, apiUrl]);

  async function linkEnrollmentToGlobalPerson(enrollmentId: string, globalPersonId: string) {
    const r = await apiRequest(
      apiUrl,
      `/api/v1/global-persons/${globalPersonId}/link-workshop-enrollment`,
      { method: 'PATCH', body: { enrollmentId } },
    );
    if (!r.ok) {
      const message =
        failureCode(r) === PROFILE_NOT_LIVE_CODE
          ? t('admin.common.profileNotLive')
          : failureMessage(r, t, t('admin.common.saveFailed'));
      if (message) toast.error(message);
      return;
    }
    searchProfileOf(null);
    if (rosterSession) await rereadRoster(rosterSession);
  }

  // ── Tabs (#list / #schedule) ────────────────────────────────────────────────────

  const [tab, setTab] = useState<'list' | 'schedule'>('list');
  useEffect(() => {
    const sync = () => setTab(window.location.hash === '#schedule' ? 'schedule' : 'list');
    sync();
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);
  function selectTab(next: 'list' | 'schedule') {
    // eslint-disable-next-line react-hooks/immutability -- intentional DOM side-effect: sync the URL hash with the active tab
    window.location.hash = next === 'schedule' ? '#schedule' : '#list';
    setTab(next);
  }
  // An instructor busy elsewhere at the same time turns the card red (rulings 553-555).
  const personClashes = useInstructorClashes(
    apiUrl,
    eventId,
    tab === 'schedule' && !loading,
    workshops,
    t,
  );

  // ── List header: fuzzy search + column filters + sort ───────────────────────────
  //
  // The whole list is fetched in one go (no server paging), so everything here
  // is a client-side derivation. Filter values live in the query string so a
  // reload or a back-navigation lands the organiser back on the same view.

  const { query, filter, setQuery, setFilter, clear: clearFilters } = useWorkshopListFilters();

  // Options come from the loaded rows: category and level are free text, so
  // there is no enum to read them from.
  const filterOptions = useMemo(() => deriveWorkshopFilterOptions(workshops), [workshops]);
  const filteredWorkshops = useMemo(
    () =>
      workshops.filter(
        (w) => fuzzyMatch(query, workshopSearchHaystack(w)) && workshopMatchesFilter(w, filter),
      ),
    [workshops, query, filter],
  );
  const getWorkshopSortValue = useCallback((row: Workshop, key: string) => {
    return workshopSortValue(row, key);
  }, []);
  const {
    sorted: visibleWorkshops,
    sortKey,
    direction,
    toggle: toggleSort,
  } = useSortableList(filteredWorkshops, getWorkshopSortValue);
  const filterActive = isWorkshopFilterActive(filter, query);

  // Workshop-only break blocks for the schedule board.
  const [breaks, setBreaks] = useState<WorkshopBreak[]>([]);
  const [breaksError, setBreaksError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const r = await apiRequest<WorkshopBreak[]>(
        apiUrl,
        `/api/v1/events/${eventId}/workshop-breaks`,
      );
      if (cancelled) return;
      if (r.ok) setBreaks(r.data);
      setBreaksError(r.ok ? null : failureMessage(r, t, t('organizer.workshopsPage.breaksUnread')));
    })();
    return () => {
      cancelled = true;
    };
  }, [apiUrl, eventId, refreshKey, t]);

  // The hours of the days, and a change the board was refused for them (rulings 1877, 1878).
  const dayHours = useDayHours(apiUrl, eventId, refreshKey);
  const [refusal, setRefusal] = useState<{ reason: string; day: DayToExtend } | null>(null);

  /** A gesture of the board was refused: with the way out when the day is too short, else said. */
  function sayBoardRefusal(failure: ApiFailure) {
    const reason = failureMessage(failure, t, t('admin.common.saveFailed'));
    if (!reason) return;
    const day = dayToExtend(failure);
    if (day) setRefusal({ reason, day });
    else toast.error(reason);
  }

  const dayNameOf = ({ dayIndex }: DayToExtend) => {
    const date = eventDays.length > 1 ? eventDays[dayIndex] : undefined;
    return date ? formatDayLabel(date, localeToBcp47(locale)) : null;
  };

  async function extendDay(day: DayToExtend): Promise<string | null> {
    const refused = await dayHours.extendDay(day, eventDays.length === 1);
    return refused && failureMessage(refused, t, t('admin.common.saveFailed'));
  }

  // Break editor modal (create when id is null, else edit existing).
  const [breakModal, setBreakModal] = useState<WorkshopBreak | { dayIndex: number } | null>(null);
  const [breakForm, setBreakForm] = useState({
    dayIndex: 0,
    startTime: '12:00',
    endTime: '13:00',
    label: '',
    color: '',
  });
  // Its Save or its Delete is sent: the dialog is closed to a second press until the answer.
  const [breakSaving, setBreakSaving] = useState(false);

  function openBreakCreate(dayIndex: number) {
    const times = newBreakTimes(calendarHours(dayHours.sheet, dayIndex));
    setBreakForm({ dayIndex, ...times, label: '', color: '' });
    setBreakModal({ dayIndex });
  }
  function openBreakEdit(b: WorkshopBreak) {
    setBreakForm({
      dayIndex: b.dayIndex,
      startTime: b.startTime,
      endTime: b.endTime,
      label: b.label ?? '',
      color: b.color ?? '',
    });
    setBreakModal(b);
  }
  async function saveBreak() {
    const editing = breakModal && 'id' in breakModal ? breakModal : null;
    const body = {
      dayIndex: breakForm.dayIndex,
      startTime: breakForm.startTime,
      endTime: breakForm.endTime,
      label: breakForm.label.trim() || null,
      color: breakForm.color || null,
    };
    const path = editing
      ? `/api/v1/workshop-breaks/${editing.id}`
      : `/api/v1/events/${eventId}/workshop-breaks`;
    setBreakSaving(true);
    const r = await apiRequest(apiUrl, path, { method: editing ? 'PATCH' : 'POST', body });
    setBreakSaving(false);
    if (!r.ok) {
      // A break overlapping a placed session is refused by name; the write had
      // no success check, so the modal closed as if it had worked.
      const message = failureMessage(r, t, t('admin.common.saveFailed'));
      if (message) toast.error(message);
      return;
    }
    setBreakModal(null);
    setRefreshKey((k) => k + 1);
  }
  async function deleteBreak() {
    const editing = breakModal && 'id' in breakModal ? breakModal : null;
    if (!editing) return;
    setBreakSaving(true);
    const r = await apiRequest(apiUrl, `/api/v1/workshop-breaks/${editing.id}`, {
      method: 'DELETE',
    });
    setBreakSaving(false);
    if (!r.ok) {
      const message = failureMessage(r, t, t('admin.common.deleteFailed'));
      if (message) toast.error(message);
      return;
    }
    setBreakModal(null);
    setRefreshKey((k) => k + 1);
  }

  // Drag/resize on the board → move the session it names, or add a session when it names none.
  async function handlePlaceSession(
    workshopId: string,
    sessionId: string | null,
    placement: { venueId: string; areaId: string | null; startTime: string; endTime: string },
  ) {
    // Cleared as a gesture starts, never by a save that lands: one drop saves the cards it pushed too, each
    // on its own, and the one that lands last must not wipe the refusal of another.
    setRefusal(null);
    // The race this touches: the board is optimistic, and the refresh below is
    // what reconciles it. A refused placement used to leave the card where the
    // operator dropped it until that refresh silently moved it back.
    // The whole place is sent: an update keeps a field it is not sent, so a card dropped on a
    // venue with no rooms sends its room as null.
    const body = {
      startTime: placement.startTime,
      endTime: placement.endTime,
      venueId: placement.venueId,
      areaId: placement.areaId,
    };
    const r = sessionId
      ? await apiRequest(apiUrl, `/api/v1/workshop-sessions/${sessionId}`, {
          method: 'PATCH',
          body,
        })
      : await apiRequest(apiUrl, `/api/v1/workshops/${workshopId}/sessions`, {
          method: 'POST',
          body,
        });
    if (!r.ok) sayBoardRefusal(r);
    setRefreshKey((k) => k + 1);
  }

  // ✕ on a card → delete its session, returning the workshop to the drawer.
  async function handleUnschedule(sessionId: string) {
    if (!(await mayDeleteSession(sessionId))) return;
    const r = await apiRequest(apiUrl, `/api/v1/workshop-sessions/${sessionId}`, {
      method: 'DELETE',
    });
    if (!r.ok) {
      const message = failureMessage(r, t, t('admin.common.deleteFailed'));
      if (message) toast.error(message);
    }
    setRefreshKey((k) => k + 1);
  }

  // Drag/resize a break bar on the board → PATCH its new HH:MM window.
  async function handleUpdateBreak(
    b: WorkshopBreak,
    times: { startTime: string; endTime: string },
  ) {
    setRefusal(null);
    const r = await apiRequest(apiUrl, `/api/v1/workshop-breaks/${b.id}`, {
      method: 'PATCH',
      body: times,
    });
    if (!r.ok) sayBoardRefusal(r);
    setRefreshKey((k) => k + 1);
  }

  async function handleDeleteBreakById(id: string) {
    const r = await apiRequest(apiUrl, `/api/v1/workshop-breaks/${id}`, { method: 'DELETE' });
    if (!r.ok) {
      const message = failureMessage(r, t, t('admin.common.deleteFailed'));
      if (message) toast.error(message);
    }
    setRefreshKey((k) => k + 1);
  }

  return (
    // Full-bleed (no max-width) so the schedule board can use the whole screen,
    // matching the main event schedule page.
    <main className="p-8">
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <div className="flex items-center gap-2 text-sm text-muted mb-1">
            <OrgCrumb slug={slug} className="hover:text-foreground-secondary" />
            <span>/</span>
            <EventCrumb
              slug={slug}
              eventId={eventId}
              className="hover:text-foreground-secondary"
              fallback={t('organizer.workshopsPage.breadcrumbEvent')}
            />
            <span>/</span>
            <span className="text-foreground font-medium">
              {t('organizer.workshopsPage.breadcrumbWorkshops')}
            </span>
          </div>
          <h1 className="font-display font-bold text-2xl sm:text-3xl">
            {t('organizer.workshopsPage.title')}
          </h1>
        </div>
        <button
          onClick={openCreate}
          disabled={isReadOnly}
          title={isReadOnly ? t('organizer.deletionRequest.archivedReadOnly') : undefined}
          className="bg-accent hover:bg-accent-hover text-accent-foreground font-semibold py-2 px-4 rounded-lg text-sm transition-colors disabled:opacity-50"
        >
          {t('organizer.workshopsPage.newWorkshop')}
        </button>
      </div>

      <SelfJoinCard apiUrl={apiUrl} eventId={eventId} readOnly={isReadOnly} />

      {/* Tabs */}
      <div className="mb-5 flex gap-1 border-b border-border">
        {(['list', 'schedule'] as const).map((tk) => (
          <button
            key={tk}
            type="button"
            onClick={() => selectTab(tk)}
            className={[
              '-mb-px border-b-2 px-4 py-2 text-sm font-medium',
              tab === tk
                ? 'border-accent text-accent'
                : 'border-transparent text-muted hover:text-foreground-secondary',
            ].join(' ')}
          >
            {tk === 'list'
              ? t('organizer.workshopsPage.tabList')
              : t('organizer.workshopsPage.tabSchedule')}
          </button>
        ))}
      </div>

      {listError && (
        <div className="mb-4">
          <ReadFailed message={listError} onRetry={readAgain} />
        </div>
      )}

      {loading ? (
        <p className="text-muted text-sm">{t('organizer.workshopsPage.loading')}</p>
      ) : listError && workshops.length === 0 ? null : tab === 'schedule' ? (
        <>
          {venuesError && (
            <div className="mb-4">
              <ReadFailed message={venuesError} onRetry={readAgain} />
            </div>
          )}
          {breaksError && (
            <div className="mb-4">
              <ReadFailed message={breaksError} onRetry={readAgain} />
            </div>
          )}
          {refusal && (
            <RefusalBanner
              key={refusal.reason}
              prefix={t('organizer.schedulePage.grid.saveFailedPrefix')}
              reason={refusal.reason}
              onDismiss={() => setRefusal(null)}
              day={isReadOnly ? null : refusal.day}
              // The board can show another day by now.
              dayName={dayNameOf(refusal.day)}
              onExtend={extendDay}
            />
          )}
          <WorkshopScheduleBoard
            workshops={workshops.map((w) => ({
              ...w,
              instructorNames: w.instructors.map((i) => i.displayName),
              // Drawn struck through, its room free (rulings 526, 528).
              sessions: w.sessions.map((s) => ({ ...s, cancelled: isCancelledSession(s) })),
            }))}
            venues={venues ?? []}
            venuesUnread={!venues}
            days={eventDays}
            timezone={eventTz}
            breaks={breaks}
            hoursSheet={dayHours.sheet}
            readOnly={isReadOnly}
            personClashes={personClashes.lines}
            busyCheck={personClashes.check}
            unknownInstructors={personClashes.unknown}
            onPlace={(wid, sid, placement) => void handlePlaceSession(wid, sid, placement)}
            onBlockClick={(_wid, sessionId) => void openRoster(sessionId)}
            onUnschedule={isReadOnly ? undefined : (sessionId) => void handleUnschedule(sessionId)}
            onAddBreak={isReadOnly ? undefined : openBreakCreate}
            onEditBreak={isReadOnly ? undefined : openBreakEdit}
            onUpdateBreak={isReadOnly ? undefined : (b, times) => void handleUpdateBreak(b, times)}
            onDeleteBreak={isReadOnly ? undefined : (id) => void handleDeleteBreakById(id)}
          />
        </>
      ) : workshops.length === 0 ? (
        <div className="text-center py-16 border-2 border-dashed border-border rounded-xl">
          <p className="text-muted text-sm">{t('organizer.workshopsPage.empty')}</p>
        </div>
      ) : (
        <>
          {filterActive && (
            <div className="mb-2 flex items-center justify-end gap-3 text-xs text-muted">
              <span>
                {t('organizer.workshopsPage.filters.matchCount', {
                  count: visibleWorkshops.length,
                  total: workshops.length,
                })}
              </span>
              <button
                type="button"
                onClick={clearFilters}
                className="font-semibold text-accent hover:text-accent-hover"
              >
                {t('organizer.workshopsPage.filters.clear')}
              </button>
            </div>
          )}
          {/* The header controls widen the columns past a laptop viewport;
              the table scrolls inside DataTable's overflow-x-auto rather than
              squeezing the schedule column into four wrapped lines. */}
          <DataTable className="min-w-[72rem]">
            <DataTableHead>
              <WorkshopsTableHeader
                sortKey={sortKey}
                direction={direction}
                onToggleSort={toggleSort}
                query={query}
                onQueryChange={setQuery}
                filter={filter}
                onFilterChange={setFilter}
                options={filterOptions}
              />
            </DataTableHead>
            <tbody>
              {visibleWorkshops.length === 0 && (
                <DataTableRow>
                  <DataTableCell colSpan={9} className="text-center text-muted">
                    {t('organizer.workshopsPage.filters.emptyFiltered')}
                  </DataTableCell>
                </DataTableRow>
              )}
              {visibleWorkshops.map((w) => {
                // Every session on its own line (ruling 515); a Workshop with none says '—'.
                const sessions = w.sessions.length > 0 ? w.sessions : [null];
                const bcp47 = localeToBcp47(locale);
                return (
                  <DataTableRow key={w.id}>
                    <DataTableCell className="relative">
                      {w.color ? (
                        <span
                          aria-hidden="true"
                          className={`absolute inset-y-0 left-0 w-1 ${accentClassFor(w.color)}`}
                        />
                      ) : null}
                      <NameButton
                        onClick={() => openEdit(w)}
                        disabled={isReadOnly}
                        className="block font-medium text-foreground"
                      >
                        {w.title}
                      </NameButton>
                      {w.instructors.length > 0 && (
                        <p className="text-xs text-muted">
                          {w.instructors.map((i) => i.displayName).join(', ')}
                        </p>
                      )}
                    </DataTableCell>
                    <DataTableCell className="text-foreground-secondary">
                      {w.category ?? '—'}
                    </DataTableCell>
                    <DataTableCell className="text-foreground-secondary">
                      {w.level ?? '—'}
                    </DataTableCell>
                    <DataTableCell className="text-foreground-secondary">
                      {w.capacity ?? '—'}
                    </DataTableCell>
                    <DataTableCell className="text-foreground-secondary">
                      {w.durationMinutes != null
                        ? t('organizer.workshopsPage.board.minutesShort', {
                            min: w.durationMinutes,
                          })
                        : '—'}
                    </DataTableCell>
                    <DataTableCell className="whitespace-nowrap text-foreground-secondary">
                      {sessions.map((s, i) => (
                        <p key={s?.id ?? i}>
                          {/* A cancelled session: struck through and named (ruling 526). */}
                          <span className={s && isCancelledSession(s) ? 'line-through' : undefined}>
                            {s ? sessionTimeRange(s, eventTz, bcp47) : '—'}
                          </span>
                          {s && isCancelledSession(s) && (
                            <span className="ml-1 font-semibold">
                              · {statusLabel('workshopSession', 'cancelled', t)}
                            </span>
                          )}
                        </p>
                      ))}
                    </DataTableCell>
                    <DataTableCell className="text-foreground-secondary">
                      {sessions.map((s, i) => (
                        <p key={s?.id ?? i}>{sessionPlaceLabel(s, w.venue?.name ?? null)}</p>
                      ))}
                    </DataTableCell>
                    <DataTableCell>
                      <select
                        value={w.status}
                        onChange={(e) => void changeStatus(w, e.target.value)}
                        disabled={isReadOnly}
                        aria-label={t('organizer.workshopsPage.statusAria')}
                        className={`${statusPillClass(workshopStatusSemantic(w.status), 'light', {
                          size: 'sm',
                        })} cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-accent`}
                      >
                        {['draft', 'published', 'running', 'completed'].map((s) => (
                          <option key={s} value={s}>
                            {STATUS_KEYS[s] ? t(STATUS_KEYS[s]) : s}
                          </option>
                        ))}
                      </select>
                    </DataTableCell>
                    <DataTableCell>
                      <div className="flex gap-3">
                        <button
                          type="button"
                          onClick={() => openEdit(w)}
                          disabled={isReadOnly}
                          title={
                            isReadOnly ? t('organizer.deletionRequest.archivedReadOnly') : undefined
                          }
                          className="text-xs font-semibold text-accent hover:text-accent-hover disabled:opacity-50"
                        >
                          {t('organizer.workshopsPage.edit')}
                        </button>
                        {/* One roster per session; with several, each names its time. */}
                        {w.sessions.map((s) => (
                          <button
                            key={s.id}
                            onClick={() => void openRoster(s.id)}
                            className="text-xs text-info hover:underline"
                          >
                            {w.sessions.length > 1
                              ? t('organizer.workshopsPage.rosterOf', {
                                  when: sessionTimeRange(s, eventTz, bcp47),
                                })
                              : t('organizer.workshopsPage.roster')}
                          </button>
                        ))}
                      </div>
                    </DataTableCell>
                  </DataTableRow>
                );
              })}
            </tbody>
          </DataTable>
        </>
      )}

      {/* Create modal */}
      <Modal
        open={showCreate}
        onClose={closeModal}
        busy={formSaving}
        size="md"
        title={
          editingId
            ? t('organizer.workshopsPage.editWorkshop')
            : t('organizer.workshopsPage.newWorkshopTitle')
        }
        footer={
          <>
            {editingId && (
              <button
                onClick={() => void handleDeleteWorkshop()}
                disabled={formSaving}
                className="mr-auto text-sm text-danger hover:underline disabled:opacity-50"
              >
                {t('organizer.workshopsPage.delete')}
              </button>
            )}
            <button onClick={closeModal} className="text-sm text-muted px-4 py-2">
              {t('organizer.schedulePage.editPopover.cancel')}
            </button>
            <button
              onClick={() => void handleSubmit()}
              disabled={formSaving}
              className="bg-accent hover:bg-accent-hover disabled:opacity-50 text-accent-foreground font-semibold py-2 px-5 rounded-lg text-sm"
            >
              {formSaving
                ? t('organizer.schedulePage.planner.saving')
                : editingId
                  ? t('organizer.schedulePage.editPopover.save')
                  : t('organizer.workshopsPage.create')}
            </button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <div>
            <label className="block text-xs font-medium text-foreground-secondary mb-1">
              {t('organizer.workshopsPage.titleLabel')}
            </label>
            <input
              type="text"
              value={form.title}
              onChange={(e) => {
                const title = e.target.value;
                setForm((f) => ({
                  ...f,
                  title,
                  // A saved Workshop's link name is fixed: the save never sends it (finding E8).
                  slug: editingId ? f.slug : nextSlugFromName(f.slug, f.title, title),
                }));
              }}
              className="w-full border border-border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-accent"
            />
          </div>
          <div>
            <label
              htmlFor="workshop-slug"
              className="block text-xs font-medium text-foreground-secondary mb-1"
            >
              {t('organizer.workshopsPage.slugLabel')}
            </label>
            <input
              id="workshop-slug"
              type="text"
              value={form.slug}
              readOnly={Boolean(editingId)}
              aria-describedby={editingId ? 'workshop-slug-fixed' : undefined}
              onChange={(e) => setForm((f) => ({ ...f, slug: slugCharacters(e.target.value) }))}
              className={`w-full border border-border rounded-lg px-3 py-1.5 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-accent${editingId ? ' bg-background text-muted' : ''}`}
            />
            {editingId && (
              <p id="workshop-slug-fixed" className="mt-1 text-xs text-muted">
                {t('organizer.workshopsPage.slugFixed')}
              </p>
            )}
          </div>
          <div>
            <label className="block text-xs font-medium text-foreground-secondary mb-1">
              {t('organizer.workshopsPage.weaponLabel')}
            </label>
            <select
              value={form.weapon}
              onChange={(e) => setForm((f) => ({ ...f, weapon: e.target.value }))}
              aria-label={t('organizer.workshopsPage.weaponLabel')}
              className="w-full border border-border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-accent"
            >
              <option value="">—</option>
              {/* Union an edited workshop's stored weapon even if it's no
                      longer an active catalog entry, so it stays selected. */}
              {(form.weapon && !weaponOptions.includes(form.weapon)
                ? [form.weapon, ...weaponOptions]
                : weaponOptions
              ).map((w) => (
                <option key={w} value={w}>
                  {w}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-foreground-secondary mb-1">
                {t('organizer.workshopsPage.categoryLabel')}
              </label>
              <input
                aria-label={t('organizer.workshopsPage.categoryLabel')}
                type="text"
                value={form.category}
                onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}
                placeholder={t('organizer.workshopsPage.categoryPlaceholder')}
                className="w-full border border-border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-accent"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-foreground-secondary mb-1">
                {t('organizer.workshopsPage.levelLabel')}
              </label>
              <input
                aria-label={t('organizer.workshopsPage.levelLabel')}
                type="text"
                value={form.level}
                onChange={(e) => setForm((f) => ({ ...f, level: e.target.value }))}
                placeholder={t('organizer.workshopsPage.levelPlaceholder')}
                className="w-full border border-border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-accent"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-foreground-secondary mb-1">
                {t('organizer.workshopsPage.languageLabel')}
              </label>
              <select
                value={form.language}
                onChange={(e) => setForm((f) => ({ ...f, language: e.target.value }))}
                className="w-full border border-border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-accent"
              >
                <option value="fr">FR</option>
                <option value="en">EN</option>
                <option value="de">DE</option>
                <option value="es">ES</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-foreground-secondary mb-1">
                {t('organizer.workshopsPage.capacityLabel')}
              </label>
              <input
                type="number"
                value={form.capacity}
                min={1}
                aria-label={t('organizer.workshopsPage.capacityLabel')}
                placeholder={t('organizer.workshopsPage.noLimit')}
                onChange={(e) =>
                  setForm((f) => ({ ...f, capacity: capacityTyped(e.target.value) }))
                }
                className="w-full border border-border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-accent"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-foreground-secondary mb-1">
                {t('organizer.workshopsPage.durationLabel')}
              </label>
              <input
                aria-label={t('organizer.workshopsPage.durationLabel')}
                type="number"
                value={form.durationMinutes}
                min={1}
                placeholder={t('organizer.workshopsPage.durationPlaceholder')}
                onChange={(e) => setForm((f) => ({ ...f, durationMinutes: e.target.value }))}
                className="w-full border border-border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-accent"
              />
            </div>
          </div>

          {/* The sessions, one line each (rulings 515, 524, 525) */}
          <WorkshopSessionsField
            lines={form.sessions}
            onChange={(sessions) => setForm((f) => ({ ...f, sessions }))}
            days={eventDays}
            venues={venues ?? []}
            workshopVenueId={form.venueId}
            durationMinutes={formDuration}
          />

          <div>
            <label className="block text-xs font-medium text-foreground-secondary mb-1">
              {t('organizer.workshopsPage.statusLabel')}
            </label>
            <select
              value={form.status}
              onChange={(e) => setForm((f) => ({ ...f, status: e.target.value }))}
              className="w-full border border-border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-accent"
            >
              <option value="draft">{t('organizer.workshopsPage.statusDraft')}</option>
              <option value="published">{t('organizer.workshopsPage.statusPublished')}</option>
              <option value="running">{t('organizer.workshopsPage.statusRunning')}</option>
              <option value="completed">{t('organizer.workshopsPage.statusCompleted')}</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-foreground-secondary mb-1">
              {t('organizer.workshopsPage.instructorsLabel')}
            </label>
            {!eventInstructors ? (
              instructorsError && <ReadFailed message={instructorsError} onRetry={readAgain} />
            ) : eventInstructors.length === 0 ? (
              <p className="text-xs text-warning">{t('organizer.workshopsPage.noInstructors')}</p>
            ) : (
              <div className="flex flex-col gap-1 max-h-32 overflow-y-auto border border-border rounded-lg p-2">
                {eventInstructors.map((ins) => (
                  <div key={ins.personId} className="flex items-center justify-between gap-2">
                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={form.instructorIds.includes(ins.personId)}
                        onChange={(e) =>
                          setForm((f) => ({
                            ...f,
                            instructorIds: e.target.checked
                              ? [...f.instructorIds, ins.personId]
                              : f.instructorIds.filter((id) => id !== ins.personId),
                          }))
                        }
                        className="rounded"
                      />
                      {ins.displayName}
                    </label>
                    {/* Once saved on this Workshop: its own bio, club and photo (564). */}
                    {form.instructorIds.includes(ins.personId) &&
                      editingWorkshop?.instructors.some(
                        (i) => i.globalPersonId === ins.personId,
                      ) && (
                        <button
                          type="button"
                          onClick={() =>
                            setDetailsFor({
                              globalPersonId: ins.personId,
                              displayName: ins.displayName,
                            })
                          }
                          aria-label={t('organizer.workshopsPage.instructorDetails.openAria', {
                            name: ins.displayName,
                          })}
                          className="text-xs font-medium text-accent hover:underline"
                        >
                          {t('organizer.workshopsPage.instructorDetails.open')}
                        </button>
                      )}
                  </div>
                ))}
              </div>
            )}
          </div>
          {/* The front desk ticks this Workshop's people on the day they arrive (540, 543). */}
          <div>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={form.autoCheckIn}
                onChange={(e) => setForm((f) => ({ ...f, autoCheckIn: e.target.checked }))}
                className="rounded"
              />
              {t('organizer.workshopsPage.autoCheckIn')}
            </label>
            <p className="mt-1 text-xs text-muted">
              {t('organizer.workshopsPage.autoCheckInHint')}
            </p>
          </div>
          {/* A full session queues people, or says "Full" (0280). The instructor sets it too. */}
          <div>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={form.waitlistEnabled}
                onChange={(e) => setForm((f) => ({ ...f, waitlistEnabled: e.target.checked }))}
                className="rounded"
              />
              {t('organizer.workshopsPage.waitlistEnabled')}
            </label>
            <p className="mt-1 text-xs text-muted">
              {t('organizer.workshopsPage.waitlistEnabledHint')}
            </p>
          </div>
          <div>
            <label className="block text-xs font-medium text-foreground-secondary mb-1">
              {t('organizer.workshopsPage.defaultVenueLabel')}
            </label>
            <select
              value={form.venueId}
              onChange={(e) => setForm((f) => ({ ...f, venueId: e.target.value }))}
              className="w-full border border-border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-accent"
            >
              <option value="">{t('organizer.workshopsPage.noDefaultVenue')}</option>
              {venues?.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
            {venuesError && !venues && (
              <div className="mt-1">
                <ReadFailed message={venuesError} onRetry={readAgain} />
              </div>
            )}
            {venues?.length === 0 && (
              <p className="mt-1 text-xs text-warning">
                {t('organizer.workshopsPage.noOrgVenues', { slug })}
              </p>
            )}
          </div>
          <WorkshopLogoField
            existingUrl={existingLogoUrl}
            previewUrl={logoPreview}
            maxBytes={WORKSHOP_LOGO_MAX_BYTES}
            disabled={formSaving}
            onStage={stageLogo}
            onClear={clearLogo}
          />
          <div>
            <label className="block text-xs font-medium text-foreground-secondary mb-1">
              {t('organizer.schedulePage.editPopover.colorLabel')}
            </label>
            <div className="flex items-center gap-2">
              <TournamentColorDot color={form.color || null} size="md" />
              <select
                value={form.color}
                onChange={(e) => setForm((f) => ({ ...f, color: e.target.value }))}
                className="flex-1 border border-border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-accent"
              >
                <option value="">{t('organizer.workshopsPage.noColor')}</option>
                {TOURNAMENT_COLORS.map((c) => (
                  <option key={c} value={c}>
                    {statusLabel('color', c, t)}
                  </option>
                ))}
              </select>
            </div>
            <p className="mt-1 text-xs text-muted">{t('organizer.workshopsPage.colorHint')}</p>
          </div>
          <div>
            <label className="block text-xs font-medium text-foreground-secondary mb-1">
              {t('organizer.workshopsPage.descriptionLabel')}
            </label>
            <textarea
              value={form.description}
              onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
              rows={3}
              className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent resize-none"
            />
          </div>
          <WorkshopTextFields
            values={form}
            onChange={(texts) => setForm((f) => ({ ...f, ...texts }))}
          />
        </div>
        {formError && <p className="text-sm text-danger mt-2">{formError}</p>}
      </Modal>

      {/* Roster modal */}
      {rosterSession && (
        <Modal
          open
          onClose={closeRoster}
          size="md"
          title={t('organizer.workshopsPage.rosterTitle')}
        >
          {rosterWorkshop && rosterSessionRow && (
            <RosterSheetActions
              workshop={rosterWorkshop}
              session={rosterSessionRow}
              roster={roster}
              tz={eventTz}
              rereading={rosterLoading}
            />
          )}
          {/* A click on the session's card opens this roster: its settings are one press further. */}
          {rosterWorkshop && !isReadOnly && (
            <RowActionButton
              variant="edit"
              className="mb-3"
              onClick={() => {
                closeRoster();
                openEdit(rosterWorkshop);
              }}
            >
              {t('organizer.workshopsPage.editFromRoster')}
            </RowActionButton>
          )}
          {rosterError && !rosterLoading && (
            <div className="mb-3">
              <ReadFailed message={rosterError} onRetry={() => void openRoster(rosterSession)} />
            </div>
          )}
          {rosterLoading ? (
            <p className="text-muted text-sm">{t('organizer.workshopsPage.loading')}</p>
          ) : roster.length === 0 ? (
            !rosterError && (
              <p className="text-muted text-sm">{t('organizer.workshopsPage.noEnrollments')}</p>
            )
          ) : (
            <div className="flex flex-col gap-2">
              {roster.map((entry) => (
                <div
                  key={entry.id}
                  className="flex items-center justify-between border border-border rounded-lg px-3 py-2 text-sm"
                >
                  <div className="min-w-0">
                    <RosterName
                      name={
                        entry.persons
                          ? `${entry.persons.givenName} ${entry.persons.familyName}`
                          : null
                      }
                      guest={entry.guest}
                      club={entry.persons?.clubs?.name ?? null}
                    />
                    <div className="flex items-center gap-2 mt-0.5">
                      <span
                        className={`text-xs px-1.5 py-0.5 rounded font-medium ${BADGE_TONE[entry.status]}`}
                      >
                        {entry.status === 'waitlisted'
                          ? t('organizer.workshopsPage.waitlistBadge', {
                              position: entry.waitlistPosition,
                            })
                          : entry.status === 'refused'
                            ? t('organizer.workshopsPage.refusedBadge')
                            : t('organizer.workshopsPage.confirmedBadge')}
                      </span>
                      {entry.global_person_id ? (
                        <span className="text-xs text-success font-medium">
                          {t('organizer.workshopsPage.linked')}
                        </span>
                      ) : linkingEnrollmentId === entry.id ? (
                        <div className="relative">
                          <input
                            aria-label={t('organizer.workshopsPage.searchGlobalPersonPlaceholder')}
                            type="search"
                            value={gpSearch}
                            onChange={(e) => setGpSearch(e.target.value)}
                            placeholder={t('organizer.workshopsPage.searchGlobalPersonPlaceholder')}
                            className="border border-border rounded px-2 py-0.5 text-xs w-40 focus:outline-none focus:ring-1 focus:ring-accent"
                          />
                          {gpResults.length > 0 && (
                            <div className="absolute top-full left-0 mt-1 bg-surface border border-border rounded shadow text-xs max-h-28 overflow-y-auto z-10 w-48">
                              {gpResults.map((gp) => (
                                <button
                                  key={gp.id}
                                  onClick={() => void linkEnrollmentToGlobalPerson(entry.id, gp.id)}
                                  className="block w-full text-left px-2 py-1 hover:bg-background border-b border-border last:border-0"
                                >
                                  {gp.display_name}
                                </button>
                              ))}
                            </div>
                          )}
                          <button
                            onClick={() => searchProfileOf(null)}
                            className="ml-1 text-xs text-muted"
                          >
                            ×
                          </button>
                        </div>
                      ) : (
                        <button
                          onClick={() => searchProfileOf(entry.id)}
                          className="text-xs text-warning hover:text-warning-hover"
                        >
                          {t('organizer.workshopsPage.link')}
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <RosterCheckIn
                      apiUrl={apiUrl}
                      sessionId={rosterSession}
                      booking={entry}
                      name={
                        entry.persons
                          ? `${entry.persons.givenName} ${entry.persons.familyName}`
                          : t('organizer.workshopsPage.unknownPerson')
                      }
                      readOnly={isReadOnly}
                      cancelled={rosterCancelled}
                      onSaved={(bookingId, checkedInAt) =>
                        setRoster((rows) =>
                          rows.map((row) => (row.id === bookingId ? { ...row, checkedInAt } : row)),
                        )
                      }
                    />
                    {entry.status === 'waitlisted' && !rosterCancelled && (
                      <button
                        onClick={() => void handlePromote(rosterSession, entry)}
                        disabled={isReadOnly}
                        className="text-xs text-success hover:underline disabled:opacity-50"
                      >
                        {t('organizer.workshopsPage.promote')}
                      </button>
                    )}
                    <button
                      onClick={() => void handleRemove(rosterSession, entry)}
                      disabled={isReadOnly}
                      title={
                        isReadOnly ? t('organizer.deletionRequest.archivedReadOnly') : undefined
                      }
                      className="text-xs text-danger hover:underline disabled:opacity-50"
                    >
                      {t('organizer.workshopsPage.remove')}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
          {/* A cancelled session takes nobody (the server refuses it too). One box per session.
              Not over a roster that was not read: it would offer who is on it already. */}
          {!rosterCancelled && !(rosterError && roster.length === 0) && (
            <RosterAddPerson
              key={`add-${rosterSession}`}
              apiUrl={apiUrl}
              eventId={eventId}
              sessionId={rosterSession}
              onRoster={new Set(roster.map((entry) => entry.personId))}
              onAdded={() => rereadRoster(rosterSession)}
              readOnly={isReadOnly}
              rereading={rosterLoading}
            />
          )}
          {/* A cancelled session does nothing (532). Not hidden while the same roster is read
              again after a Remove or a Promote: the draft and the "Sent" line stay. Another
              session's roster starts empty (`openRoster`), so the box waits for its read. */}
          {rosterWorkshop && !rosterCancelled && rosterBooked > 0 && (
            <RosterMessage
              key={rosterSession}
              apiUrl={apiUrl}
              workshopId={rosterWorkshop.id}
              sessionId={rosterSession}
              count={rosterBooked}
              confirm={confirm}
              readOnly={isReadOnly}
              rereading={rosterLoading}
            />
          )}
        </Modal>
      )}

      {/* Break editor modal */}
      {breakModal && (
        <Modal
          open
          onClose={() => setBreakModal(null)}
          busy={breakSaving}
          size="sm"
          title={
            'id' in breakModal
              ? t('organizer.workshopsPage.editBreak')
              : t('organizer.workshopsPage.newBreak')
          }
          footer={
            <div className="flex w-full items-center justify-between gap-3">
              {'id' in breakModal ? (
                <button
                  onClick={() => void deleteBreak()}
                  disabled={breakSaving}
                  className="text-sm text-danger hover:underline disabled:opacity-50"
                >
                  {t('organizer.workshopsPage.delete')}
                </button>
              ) : (
                <span />
              )}
              <div className="flex gap-2">
                <button
                  onClick={() => setBreakModal(null)}
                  disabled={breakSaving}
                  className="text-sm text-muted px-4 py-2 disabled:opacity-50"
                >
                  {t('organizer.schedulePage.editPopover.cancel')}
                </button>
                <button
                  onClick={() => void saveBreak()}
                  disabled={breakSaving}
                  className="bg-accent hover:bg-accent-hover disabled:opacity-50 text-accent-foreground font-semibold py-2 px-5 rounded-lg text-sm"
                >
                  {breakSaving
                    ? t('organizer.schedulePage.planner.saving')
                    : t('organizer.schedulePage.editPopover.save')}
                </button>
              </div>
            </div>
          }
        >
          <div className="flex flex-col gap-3">
            {eventDays.length > 1 && (
              <div>
                <label className="block text-xs font-medium text-foreground-secondary mb-1">
                  {t('organizer.workshopsPage.dayLabel')}
                </label>
                <select
                  value={breakForm.dayIndex}
                  onChange={(e) =>
                    setBreakForm((f) => ({ ...f, dayIndex: Number(e.target.value) }))
                  }
                  className="w-full border border-border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-accent"
                >
                  {eventDays.map((d, i) => (
                    <option key={d} value={i}>
                      {t('organizer.schedulePage.grid.dayTab', {
                        n: i + 1,
                        date: formatDayLabel(d, localeToBcp47(locale)),
                      })}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-foreground-secondary mb-1">
                  {t('organizer.schedulePage.editPopover.startLabel')}
                </label>
                <Time24Input
                  value={breakForm.startTime}
                  onChange={(v) => setBreakForm((f) => ({ ...f, startTime: v }))}
                  aria-label={t('organizer.workshopsPage.breakStartAria')}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-foreground-secondary mb-1">
                  {t('organizer.schedulePage.editPopover.endLabel')}
                </label>
                <Time24Input
                  value={breakForm.endTime}
                  onChange={(v) => setBreakForm((f) => ({ ...f, endTime: v }))}
                  aria-label={t('organizer.workshopsPage.breakEndAria')}
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-foreground-secondary mb-1">
                {t('organizer.schedulePage.planner.labelLabel')}
              </label>
              <input
                aria-label={t('organizer.schedulePage.planner.labelLabel')}
                type="text"
                value={breakForm.label}
                placeholder={t('organizer.workshopsPage.breakLabelPlaceholder')}
                onChange={(e) => setBreakForm((f) => ({ ...f, label: e.target.value }))}
                className="w-full border border-border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-accent"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-foreground-secondary mb-1">
                {t('organizer.schedulePage.editPopover.colorLabel')}
              </label>
              <div className="flex flex-wrap gap-1.5">
                {['', '#f59e0b', '#ef4444', '#10b981', '#3b82f6', '#8b5cf6', '#64748b'].map((c) => (
                  <button
                    key={c || 'none'}
                    type="button"
                    aria-label={
                      c
                        ? t('organizer.workshopsPage.colorAria', { hex: c })
                        : t('organizer.workshopsPage.noColor')
                    }
                    onClick={() => setBreakForm((f) => ({ ...f, color: c }))}
                    className={[
                      'flex h-6 w-6 items-center justify-center rounded-full border text-[10px]',
                      breakForm.color === c ? 'ring-2 ring-foreground ring-offset-1' : '',
                      c ? '' : 'bg-surface text-muted',
                    ].join(' ')}
                    style={c ? { backgroundColor: c, borderColor: c } : undefined}
                  >
                    {c ? '' : '∅'}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </Modal>
      )}
      {detailsFor && editingId && (
        <InstructorDetailsPanel
          apiUrl={apiUrl}
          workshopId={editingId}
          instructor={detailsFor}
          onClose={() => setDetailsFor(null)}
        />
      )}
      {confirmDialog}
    </main>
  );
}

// i18n keys for the status <select> option labels; the pill styling comes from
// the canonical workshopStatusSemantic → statusPillClass helper, which a
// <select> can share even though it can never be a <StatusBadge>.
const STATUS_KEYS: Record<string, string> = {
  draft: 'organizer.workshopsPage.statusDraft',
  published: 'organizer.workshopsPage.statusPublished',
  running: 'organizer.workshopsPage.statusRunning',
  completed: 'organizer.workshopsPage.statusCompleted',
};
