'use client';

/**
 * OrganizerEventContext
 *
 * Holds the "currently selected event" for an organizer's session, separate
 * from the URL. The URL still wins when it carries an `eventId` segment (the
 * canonical source of truth on event-scoped routes), but on org-scoped
 * routes — /org/[slug]/rulesets, /org/[slug]/settings/* — the URL
 * has no eventId and the context picks up the slack so the Event nav
 * section stays visible and the switcher keeps a current selection.
 *
 * Persistence: `localStorage` keyed per org slug
 * (`myclash.organizer.selectedEvent.{slug}`). This survives hard refreshes
 * and across logins on the same browser.
 *
 * Resolution priority:
 *   1. URL eventId (if present) → wins, and writes through to localStorage.
 *   2. localStorage (when the stored id matches one of the org's events).
 *   3. Auto-pick from the org's events:
 *        - status='running' (live) → top priority.
 *        - status='published' AND start_date >= now → soonest first.
 *        - else first event (events come back start_date DESC).
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { fetchRenewingLogin } from '@myclash/api-client';
import { asOrgMenuProfile, type OrgMenuProfile } from '@myclash/types';
import type { EventPhaseUses } from '@myclash/types/tournament-format';
import { getPublicApiUrl } from '../lib/api-url';

const apiUrl = getPublicApiUrl();

export interface OrgEventSummary {
  id: string;
  name: string;
  status: string;
  start_date: string | null;
  end_date: string | null;
  updated_at?: string | null;
  /** The Event's IANA zone (`events.timezone`, never null): its clock for a page's dates. */
  timezone: string;
  /**
   * The Event holds a team Tournament: the menu offers Teams. camelCase on the wire beside its
   * snake_case siblings (`events.service.ts`, the org Event list).
   */
  hasTeamTournament: boolean;
  /**
   * The phases its Tournaments' formats use (S3): the menu hides an entry none uses. Null: no
   * Tournament yet, nothing to hide by.
   */
  phaseUses: EventPhaseUses | null;
}

interface OrganizerEventContextValue {
  orgId: string | null;
  orgSlug: string;
  orgName: string | null;
  orgLogoUrl: string | null;
  /** The organisation's sidebar profile; `everything` until the organisation loads. */
  menuProfile: OrgMenuProfile;
  events: OrgEventSummary[];
  /**
   * Non-null when the most recent events-list fetch failed. The shell
   * surfaces this inline in the picker so a 403/500/offline run isn't
   * silently rendered as "no events".
   */
  eventsError: string | null;
  selectedEventId: string | null;
  currentEvent: OrgEventSummary | null;
  selectEvent: (id: string) => void;
  /**
   * Re-fetch the org metadata (name, logo). Used by pages that mutate the
   * org from outside the context — without this, the shell keeps showing
   * the stale name / logo until the next provider mount (logout/login).
   */
  refetchOrg: () => Promise<void>;
  /**
   * Re-fetch the org's events list. Call this after creating, renaming,
   * or deleting an event so the picker reflects the change without a
   * hard refresh. Mirrors the refetchOrg pattern.
   */
  refetchEvents: () => Promise<void>;
}

const OrganizerEventContext = createContext<OrganizerEventContextValue | null>(null);

function storageKey(slug: string): string {
  return `myclash.organizer.selectedEvent.${slug}`;
}

export function pickAutoEvent(events: readonly OrgEventSummary[]): OrgEventSummary | null {
  const live = events.find((e) => e.status === 'running');
  if (live) return live;
  const now = Date.now();
  const upcoming = events
    .filter((e) => e.status === 'published' && e.start_date && Date.parse(e.start_date) >= now)
    .sort((a, b) => Date.parse(a.start_date!) - Date.parse(b.start_date!))[0];
  if (upcoming) return upcoming;
  return events[0] ?? null;
}

export function OrganizerEventContextProvider({
  slug,
  urlEventId,
  children,
}: {
  slug: string;
  urlEventId: string | null;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const [orgId, setOrgId] = useState<string | null>(null);
  const [orgName, setOrgName] = useState<string | null>(null);
  const [orgLogoUrl, setOrgLogoUrl] = useState<string | null>(null);
  const [menuProfile, setMenuProfile] = useState<OrgMenuProfile>('everything');
  const [events, setEvents] = useState<OrgEventSummary[]>([]);
  const [eventsError, setEventsError] = useState<string | null>(null);
  const [selectedEventId, setSelectedEventIdState] = useState<string | null>(null);

  // Resolve orgId + orgName + orgLogoUrl from slug. Mirrors the lookup the
  // shell did previously; centralising it here so every org-scoped page can
  // read org branding from the same source.
  //
  // Exposed as `refetchOrg` so write-side pages (rename, logo upload) can
  // invalidate this snapshot without remounting the provider — the alternative
  // was relying on logout/login to re-fetch, which is what the user actually
  // observed in the wild before this helper existed.
  //
  // THE RACE. The mount's read and a page's re-read after its save can be in flight together, and
  // the older one can land last: a mount read sent before the save would put the old menu profile
  // (or name, or logo) back. Only the newest read's answer is kept.
  const latestOrgRead = useRef(0);
  // The club whose read has come. A re-read after a save that fails then says nothing of its Events:
  // their list is on screen, and only a new read of it would take the words away.
  const clubRead = useRef<string | null>(null);
  const refetchOrg = useCallback(
    async (signal?: AbortSignal): Promise<void> => {
      if (!slug) return;
      const read = ++latestOrgRead.current;
      try {
        // Renewed on a 401, as the pages' own reads are: the list this leads to is what
        // closes an archived Event's pages (ruling 380), and a login lasts an hour.
        const res = await fetchRenewingLogin(
          apiUrl,
          `/api/v1/organizations/slug/${encodeURIComponent(slug)}`,
          { credentials: 'include', ...(signal ? { signal } : {}) },
        );
        if (read !== latestOrgRead.current) return;
        if (!res.ok) {
          if (clubRead.current !== slug)
            setEventsError(`${res.status} ${res.statusText || t('admin.common.requestFailed')}`);
          return;
        }
        const raw = (await res.json()) as Record<string, unknown>;
        if (read !== latestOrgRead.current) return;
        clubRead.current = slug;
        if (typeof raw['id'] === 'string') setOrgId(raw['id']);
        if (typeof raw['name'] === 'string') setOrgName(raw['name']);
        const logo = raw['logo_url'] ?? raw['logoUrl'];
        if (typeof logo === 'string') setOrgLogoUrl(logo);
        else setOrgLogoUrl(null);
        setMenuProfile(asOrgMenuProfile(raw['menu_profile']));
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
        if (read !== latestOrgRead.current) return;
        // The name and logo on screen stay. Without the organisation the Event list is never
        // asked for, so its picker must not say "no events".
        if (clubRead.current !== slug)
          setEventsError(err instanceof Error ? err.message : t('admin.common.loadEventsFailed'));
      }
    },
    [slug, t],
  );

  useEffect(() => {
    if (!slug) return;
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async org fetch; setState runs after the awaited request, not synchronously
    void refetchOrg(controller.signal);
    return () => controller.abort();
  }, [slug, refetchOrg]);

  // Fetch the org's events for the switcher + auto-pick logic. We always
  // want the list available so the inline switcher can show options on
  // any route, not just event-scoped ones.
  //
  // Exposed as `refetchEvents` so write-side pages (create, delete,
  // rename) can invalidate the snapshot without remounting the
  // provider — without this hook a freshly-created event stayed
  // invisible in the picker until the next hard refresh / login.
  //
  // Non-200s and network errors now surface via `eventsError` instead
  // of being silently swallowed. The shell renders the error inline so
  // the next 403/500 is debuggable rather than ambiguous-empty.
  //
  // THE RACE, as `refetchOrg`'s: the mount's read and a page's re-read after its save (a
  // Tournament created, its kind changed) can be in flight together, and the older one can land
  // last: it would put back a list without the Event's new team Tournament, and the menu would
  // lose its Teams entry. Only the newest read's answer is kept.
  const latestEventsRead = useRef(0);
  const refetchEvents = useCallback(
    async (signal?: AbortSignal): Promise<void> => {
      if (!orgId) return;
      const read = ++latestEventsRead.current;
      try {
        const res = await fetchRenewingLogin(apiUrl, `/api/v1/organizations/${orgId}/events`, {
          credentials: 'include',
          ...(signal ? { signal } : {}),
        });
        if (read !== latestEventsRead.current) return;
        if (!res.ok) {
          setEventsError(`${res.status} ${res.statusText || t('admin.common.requestFailed')}`);
          return;
        }
        const data = (await res.json()) as OrgEventSummary[];
        if (read !== latestEventsRead.current) return;
        setEvents(data ?? []);
        setEventsError(null);
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
        // An older read that fails late says nothing over the newer one's list.
        if (read !== latestEventsRead.current) return;
        setEventsError(err instanceof Error ? err.message : t('admin.common.loadEventsFailed'));
      }
    },
    [orgId, t],
  );

  useEffect(() => {
    if (!orgId) return;
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async events fetch; setState runs after the awaited request, not synchronously
    void refetchEvents(controller.signal);
    return () => controller.abort();
  }, [orgId, refetchEvents]);

  // Resolve selectedEventId following the priority chain:
  //   URL eventId → localStorage → auto-pick from events.
  // The URL value overwrites localStorage so refreshing on a deep event
  // route updates "last seen" for next non-event nav.
  useEffect(() => {
    if (urlEventId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- syncs selected event from the URL param into local state; behaviour-preserving
      setSelectedEventIdState(urlEventId);
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(storageKey(slug), urlEventId);
        } catch {
          // ignore storage failures (private mode, quota, etc)
        }
      }
      return;
    }
    if (typeof window !== 'undefined') {
      let stored: string | null = null;
      try {
        stored = localStorage.getItem(storageKey(slug));
      } catch {
        stored = null;
      }
      if (stored && events.some((e) => e.id === stored)) {
        setSelectedEventIdState(stored);
        return;
      }
    }
    if (events.length > 0) {
      const chosen = pickAutoEvent(events);
      if (chosen) setSelectedEventIdState(chosen.id);
    }
  }, [urlEventId, slug, events]);

  const selectEvent = useCallback(
    (id: string) => {
      setSelectedEventIdState(id);
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(storageKey(slug), id);
        } catch {
          // ignore
        }
      }
    },
    [slug],
  );

  const currentEvent = useMemo(
    () => events.find((e) => e.id === selectedEventId) ?? null,
    [events, selectedEventId],
  );

  const refetchOrgPublic = useCallback(async () => {
    await refetchOrg();
  }, [refetchOrg]);

  const refetchEventsPublic = useCallback(async () => {
    await refetchEvents();
  }, [refetchEvents]);

  const value = useMemo<OrganizerEventContextValue>(
    () => ({
      orgId,
      orgSlug: slug,
      orgName,
      orgLogoUrl,
      menuProfile,
      events,
      eventsError,
      selectedEventId,
      currentEvent,
      selectEvent,
      refetchOrg: refetchOrgPublic,
      refetchEvents: refetchEventsPublic,
    }),
    [
      orgId,
      slug,
      orgName,
      orgLogoUrl,
      menuProfile,
      events,
      eventsError,
      selectedEventId,
      currentEvent,
      selectEvent,
      refetchOrgPublic,
      refetchEventsPublic,
    ],
  );

  return <OrganizerEventContext.Provider value={value}>{children}</OrganizerEventContext.Provider>;
}

export function useOrganizerSelectedEvent(): OrganizerEventContextValue {
  const ctx = useContext(OrganizerEventContext);
  if (!ctx) {
    throw new Error('useOrganizerSelectedEvent must be used within OrganizerEventContextProvider');
  }
  return ctx;
}
