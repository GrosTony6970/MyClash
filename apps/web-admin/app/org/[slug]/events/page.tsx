'use client';

/**
 * /org/[slug]/events — Events list (R1 of the events-list overhaul)
 *
 * Replaces the prior redirect shim with the table-driven view that used to
 * live at /events/manage. Adds columns for logo thumbnail, creator name,
 * split start/end dates, and a visibility badge that's a one-click toggle
 * between draft and published.
 *
 * Backend dependencies (see migration 0058 + events.service.ts):
 *   - GET /api/v1/organizations/:orgId/events now returns
 *     `created_by_user_id`, `created_by_user_name`, `logo_url`, and
 *     `tournament_count` on every row.
 *   - POST /api/v1/events/:id/logo accepts multipart and stores the result
 *     in `events.logo_url`.
 */

import {
  Button,
  DataTable,
  DataTableCell,
  DataTableHead,
  DataTableRow,
  EventKindBadge,
  Modal,
  SortableHeader,
  formatCountryName,
  statusPillTone,
  tournamentStatusSemantic,
  useSortableList,
  type SortableHeaderProps,
  statusLabel,
  statusLabelKey,
} from '@myclash/ui';
import { allowsDirectHardDelete, asEventKind, type EventKind } from '@myclash/types';
import { localeToBcp47, type AppLocale } from '@myclash/time';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { type ChangeEvent, useEffect, useRef, useState } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { validateLogoFile } from '../../../../src/lib/validate-logo-file';
import { RequestDeletionModal } from './_components/RequestDeletionModal';
import { apiRequest, failureMessage, type ApiFailure } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';
import { ReadFailed } from '@/components/ReadFailed';
import { visibilityFailureMessage } from '@/lib/event-status-refusal';
import { SETTINGS_HASH } from './[eventId]/_settings/event-settings-form';

interface OrgEvent {
  id: string;
  slug: string;
  name: string;
  city: string | null;
  country: string | null;
  startDate: string;
  endDate: string;
  status: string;
  createdAt: string;
  createdByUserId: string | null;
  createdByUserName: string | null;
  logoUrl: string | null;
  tournamentCount: number;
  participantCount: number;
  // True when any match has progressed past `scheduled` — hard delete is then
  // forbidden and the event must go through the deletion-request flow.
  hasRecordedResults: boolean;
  // standard | test | club. Test events are hidden from public/personal/stats;
  // club events stay public but are never rated. Both hard-delete directly,
  // even with recorded results.
  eventKind: EventKind;
}

function normalizeEvent(row: Record<string, unknown>): OrgEvent {
  return {
    id: String(row['id']),
    slug: String(row['slug'] ?? ''),
    name: String(row['name'] ?? ''),
    city: typeof row['city'] === 'string' ? row['city'] : null,
    country: typeof row['country'] === 'string' ? row['country'] : null,
    startDate: String(row['startDate'] ?? row['start_date'] ?? ''),
    endDate: String(row['endDate'] ?? row['end_date'] ?? ''),
    status: String(row['status'] ?? 'draft'),
    createdAt: String(row['createdAt'] ?? row['created_at'] ?? ''),
    createdByUserId:
      typeof (row['createdByUserId'] ?? row['created_by_user_id']) === 'string'
        ? String(row['createdByUserId'] ?? row['created_by_user_id'])
        : null,
    createdByUserName:
      typeof (row['createdByUserName'] ?? row['created_by_user_name']) === 'string'
        ? String(row['createdByUserName'] ?? row['created_by_user_name'])
        : null,
    logoUrl:
      typeof (row['logoUrl'] ?? row['logo_url']) === 'string'
        ? String(row['logoUrl'] ?? row['logo_url'])
        : null,
    tournamentCount: Number(row['tournamentCount'] ?? row['tournament_count'] ?? 0),
    participantCount: Number(row['participantCount'] ?? row['participant_count'] ?? 0),
    hasRecordedResults: (row['hasRecordedResults'] ?? row['has_recorded_results']) === true,
    eventKind: asEventKind(row['eventKind'] ?? row['event_kind']),
  };
}

/** The list opens newest-first — an organiser's own events, most recent on top. */
const INITIAL_SORT = { key: 'createdAt', direction: 'desc' } as const;

/**
 * Column key → the value `useSortableList` compares on.
 *
 * Module-level so its identity is stable across renders; the hook memoizes on
 * it. `visibility` sorts on the underlying draft/published split rather than
 * the badge text, so the order does not change with the locale.
 */
function getEventSortValue(row: OrgEvent, key: string): unknown {
  switch (key) {
    case 'name':
      return row.name;
    case 'createdAt':
      return row.createdAt;
    case 'createdBy':
      return row.createdByUserName ?? '';
    case 'startDate':
      return row.startDate;
    case 'endDate':
      return row.endDate;
    case 'tournamentCount':
      return row.tournamentCount;
    case 'participantCount':
      return row.participantCount;
    case 'visibility':
      return row.status === 'draft' ? 0 : 1;
    default:
      return '';
  }
}

export default function OrgEventsListPage() {
  const params = useParams<{ slug: string }>();
  const { slug } = params;
  const apiUrl = getPublicApiUrl();
  const { t, locale } = useI18n();

  const [events, setEvents] = useState<OrgEvent[]>([]);
  const [orgName, setOrgName] = useState<string>(slug);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<OrgEvent | null>(null);
  // Event targeted by the "Request deletion" modal (archive + submit request).
  const [deletionTarget, setDeletionTarget] = useState<OrgEvent | null>(null);
  // event id → pending deletion request, so rows under review show the pending
  // pill + a cancel action instead of a delete button.
  const [pendingDeletions, setPendingDeletions] = useState<Map<string, { id: string }>>(new Map());
  // Not read: a row then offers no deletion, for one may already wait for its answer.
  const [deletionsUnread, setDeletionsUnread] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // One ref per row, keyed by event id, so the per-row "Upload logo" button
  // can trigger its own hidden <input type="file">.
  const logoInputs = useRef<Record<string, HTMLInputElement | null>>({});

  // Returns the failure rather than throwing it, so `load` below renders the
  // API's own reason instead of the one sentence this used to throw for both of
  // its two very different refusals.
  const fetchEvents = async (signal: AbortSignal) => {
    const orgRes = await apiRequest<{ id: string; name: string }>(
      apiUrl,
      `/api/v1/organizations/slug/${encodeURIComponent(slug)}`,
      { signal },
    );
    if (!orgRes.ok) return { failure: orgRes as ApiFailure };
    const org = orgRes.data;

    const eventsRes = await apiRequest<Array<Record<string, unknown>>>(
      apiUrl,
      `/api/v1/organizations/${org.id}/events`,
      { signal },
    );
    if (!eventsRes.ok) return { failure: eventsRes as ApiFailure };

    // Pending deletion requests for the org — one read, mapped by event id so
    // rows can show "under review" inline rather than the delete control.
    const pendingRes = await apiRequest<Array<Record<string, unknown>>>(
      apiUrl,
      `/api/v1/organizations/${org.id}/deletion-requests?status=pending`,
      { signal },
    );
    const pending = new Map<string, { id: string }>();
    for (const row of pendingRes.ok ? (pendingRes.data ?? []) : []) {
      const targetType = String(row['targetType'] ?? row['target_type'] ?? '');
      const targetId = String(row['targetId'] ?? row['target_id'] ?? '');
      const id = String(row['id'] ?? '');
      if (targetType === 'event' && targetId && id) pending.set(targetId, { id });
    }

    // `failure: undefined` on the success shape so the two returns form a
    // discriminated union — without it `result.failure` is a property TypeScript
    // cannot find on one half.
    return {
      failure: undefined,
      orgName: org.name,
      events: eventsRes.data.map(normalizeEvent),
      pending: pendingRes.ok ? pending : null,
    };
  };

  const load = () => {
    const controller = new AbortController();
    setLoading(true);
    void fetchEvents(controller.signal)
      .then((result) => {
        if (result.failure) {
          // No message is the unmount, or the load that replaced this one.
          const message = failureMessage(result.failure, t, t('organizer.events.loadError'));
          if (message) setLoadError(message);
          return;
        }
        setOrgName(result.orgName);
        setEvents(result.events);
        if (result.pending) setPendingDeletions(result.pending);
        setDeletionsUnread(!result.pending);
        setLoadError(null);
        setError(null);
      })
      .finally(() => setLoading(false));
    return controller;
  };

  useEffect(() => {
    // load() flips setLoading(true) synchronously — intentional for the initial
    // fetch spinner; not a cascading-render hazard.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    const controller = load();
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, apiUrl]);

  const {
    sorted: sortedEvents,
    sortKey,
    direction,
    toggle: toggleSort,
  } = useSortableList(events, getEventSortValue, INITIAL_SORT);

  /** Everything a sortable column header needs except its label. */
  const sortProps = (columnKey: string): Omit<SortableHeaderProps, 'label'> => ({
    columnKey,
    currentKey: sortKey,
    direction,
    onToggle: toggleSort,
    ariaSortAsc: t('admin.common.sortAscLabel'),
    ariaSortDesc: t('admin.common.sortDescLabel'),
  });

  async function toggleVisibility(event: OrgEvent) {
    // The visibility toggle flips between draft ↔ published only. Events at
    // running/completed/archived keep their status (the button is disabled).
    const mode = event.status === 'draft' ? 'publish' : 'unpublish';
    setBusyId(event.id);
    setError(null);
    setNotice(null);
    try {
      const r = await apiRequest(apiUrl, `/api/v1/events/${event.id}/${mode}`, { method: 'POST' });
      if (!r.ok) {
        const message = visibilityFailureMessage(r, t, t('organizer.events.visibilityError'));
        if (message) setError(message);
        return;
      }
      setNotice(
        t(mode === 'publish' ? 'organizer.events.published' : 'organizer.events.unpublished'),
      );
      load();
    } finally {
      setBusyId(null);
    }
  }

  async function uploadLogo(eventId: string, file: File) {
    const check = validateLogoFile(file);
    if (!check.ok) {
      setError(t(check.errorKey));
      return;
    }
    setBusyId(eventId);
    setError(null);
    setNotice(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const r = await apiRequest(apiUrl, `/api/v1/events/${eventId}/logo`, {
        method: 'POST',
        body: fd,
      });
      if (!r.ok) {
        const message = failureMessage(r, t, t('organizer.events.logoUploadFailed'));
        if (message) setError(message);
        return;
      }
      setNotice(t('organizer.events.logoUploadSuccess'));
      load();
    } finally {
      setBusyId(null);
    }
  }

  async function hardDeleteEvent() {
    if (!confirmDelete) return;
    setBusyId(confirmDelete.id);
    setError(null);
    setNotice(null);
    try {
      const r = await apiRequest(apiUrl, `/api/v1/events/${confirmDelete.id}?mode=hard`, {
        method: 'DELETE',
      });
      if (!r.ok) {
        // A hard delete is refused by what still points at the event. The
        // operator has to know which, or the button just looks broken.
        const message = failureMessage(r, t, t('organizer.events.deleteError'));
        if (message) setError(message);
        return;
      }
      setConfirmDelete(null);
      setNotice(t('organizer.events.deleted'));
      load();
    } finally {
      setBusyId(null);
    }
  }

  async function cancelDeletionRequest(event: OrgEvent) {
    const pending = pendingDeletions.get(event.id);
    if (!pending) return;
    setBusyId(event.id);
    setError(null);
    setNotice(null);
    try {
      const r = await apiRequest(apiUrl, `/api/v1/deletion-requests/${pending.id}/cancel`, {
        method: 'PATCH',
      });
      if (!r.ok) {
        const message = failureMessage(r, t, t('common.error'));
        if (message) setError(message);
        return;
      }
      setNotice(t('organizer.deletionRequest.deletionRequestCancelled'));
      load();
    } finally {
      setBusyId(null);
    }
  }

  return (
    <main className="mx-auto max-w-[110rem] px-6 py-8 lg:px-8">
      <div className="mb-8 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-accent">
            {t('organizer.events.eyebrow')}
          </p>
          <h1 className="mt-2 font-display font-bold text-2xl sm:text-3xl text-foreground">
            {t('organizer.events.listTitle')}
          </h1>
          <p className="mt-1 text-sm text-muted">
            {t('organizer.events.listDescription', { organization: orgName })}
          </p>
        </div>
        <Link
          href={`/org/${slug}/events/new`}
          className="inline-flex w-fit items-center rounded-md bg-accent px-5 py-2.5 text-sm font-semibold text-accent-foreground shadow-sm transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2"
        >
          {t('organizer.events.create')}
        </Link>
      </div>

      {error && (
        <div className="mb-6 rounded-md border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
          {error}
        </div>
      )}
      {notice && (
        <div className="mb-6 rounded-md border border-success/30 bg-success/10 px-4 py-3 text-sm text-success">
          {notice}
        </div>
      )}

      <section>
        {!loading && (loadError ?? deletionsUnread) && (
          <div className="mb-6">
            <ReadFailed
              message={loadError ?? t('organizer.events.deletionsUnread')}
              onRetry={() => void load()}
            />
          </div>
        )}
        {loading && (
          <div className="flex items-center gap-2 px-5 py-8 text-sm text-muted">
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-border border-t-accent" />
            {t('organizer.events.loading')}
          </div>
        )}

        {!loading && !loadError && events.length === 0 && (
          <div className="flex flex-col items-center justify-center px-6 py-20 text-center">
            <h2 className="mb-3 font-display font-semibold text-lg sm:text-xl text-foreground">
              {t('organizer.dashboard.emptyTitle')}
            </h2>
            <p className="mb-6 max-w-md text-sm text-muted">
              {t('organizer.dashboard.emptyDescription')}
            </p>
            <Link
              href={`/org/${slug}/events/new`}
              className="rounded-md bg-accent px-6 py-2.5 text-sm font-semibold text-accent-foreground transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2"
            >
              {t('organizer.events.create')}
            </Link>
          </div>
        )}

        {!loading && events.length > 0 && (
          <DataTable>
            <DataTableHead>
              <DataTableCell as="th">{t('organizer.events.table.logo')}</DataTableCell>
              <DataTableCell as="th">
                <SortableHeader label={t('organizer.events.table.event')} {...sortProps('name')} />
              </DataTableCell>
              <DataTableCell as="th">
                <SortableHeader
                  label={t('organizer.events.table.created')}
                  {...sortProps('createdAt')}
                />
              </DataTableCell>
              <DataTableCell as="th">
                <SortableHeader
                  label={t('organizer.events.table.createdBy')}
                  {...sortProps('createdBy')}
                />
              </DataTableCell>
              <DataTableCell as="th" className="text-center">
                <SortableHeader
                  label={t('organizer.events.table.tournaments')}
                  {...sortProps('tournamentCount')}
                  align="center"
                />
              </DataTableCell>
              <DataTableCell as="th" className="text-center">
                <SortableHeader
                  label={t('organizer.events.table.participants')}
                  {...sortProps('participantCount')}
                  align="center"
                />
              </DataTableCell>
              <DataTableCell as="th">
                <SortableHeader
                  label={t('organizer.events.table.startDate')}
                  {...sortProps('startDate')}
                />
              </DataTableCell>
              <DataTableCell as="th">
                <SortableHeader
                  label={t('organizer.events.table.endDate')}
                  {...sortProps('endDate')}
                />
              </DataTableCell>
              <DataTableCell as="th">
                <SortableHeader
                  label={t('organizer.events.table.visibility')}
                  {...sortProps('visibility')}
                />
              </DataTableCell>
              <DataTableCell as="th">{t('organizer.events.table.actions')}</DataTableCell>
            </DataTableHead>
            <tbody>
              {sortedEvents.map((event) => (
                <DataTableRow key={event.id}>
                  <DataTableCell>
                    <Link
                      href={`/org/${slug}/events/${event.id}`}
                      className="block h-10 w-10 overflow-hidden rounded-md border border-border bg-background"
                      aria-label={event.name}
                    >
                      {event.logoUrl ? (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img src={event.logoUrl} alt="" className="h-full w-full object-cover" />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-[10px] font-semibold uppercase tracking-wider text-muted">
                          {event.name.slice(0, 2)}
                        </div>
                      )}
                    </Link>
                  </DataTableCell>
                  <DataTableCell>
                    <Link
                      href={`/org/${slug}/events/${event.id}`}
                      className="font-semibold text-foreground hover:text-accent"
                    >
                      {event.name}
                    </Link>
                    <EventKindBadge
                      kind={event.eventKind}
                      label={t(
                        event.eventKind === 'club'
                          ? 'organizer.events.clubBadge'
                          : 'organizer.events.testBadge',
                      )}
                      className="ml-2 align-middle"
                    />
                    <p className="mt-1 text-xs text-muted">
                      {[event.city, formatCountryName(event.country, locale)]
                        .filter(Boolean)
                        .join(', ') || t('organizer.dashboard.noLocation')}
                    </p>
                  </DataTableCell>
                  <DataTableCell className="text-foreground-secondary">
                    {formatDate(event.createdAt, locale)}
                  </DataTableCell>
                  <DataTableCell className="text-foreground-secondary">
                    {event.createdByUserName ?? '—'}
                  </DataTableCell>
                  <DataTableCell className="text-center font-mono tabular-nums text-foreground-secondary">
                    {event.tournamentCount}
                  </DataTableCell>
                  <DataTableCell className="text-center font-mono tabular-nums text-foreground-secondary">
                    {event.participantCount}
                  </DataTableCell>
                  <DataTableCell className="text-foreground-secondary">
                    {formatDate(event.startDate, locale)}
                  </DataTableCell>
                  <DataTableCell className="text-foreground-secondary">
                    {formatDate(event.endDate, locale)}
                  </DataTableCell>
                  <DataTableCell>
                    {event.status === 'draft' ? (
                      <button
                        type="button"
                        onClick={() => void toggleVisibility(event)}
                        disabled={busyId === event.id}
                        className="inline-flex items-center gap-1.5 rounded-md bg-success px-3 py-1.5 text-xs font-semibold text-success-foreground shadow-sm transition-colors hover:bg-success-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-60"
                        title={t('organizer.events.setPublic')}
                      >
                        <svg
                          aria-hidden="true"
                          viewBox="0 0 20 20"
                          fill="currentColor"
                          className="h-3.5 w-3.5"
                        >
                          <path d="M3.105 3.105a.75.75 0 01.815-.16l13.5 5.25a.75.75 0 010 1.41l-13.5 5.25a.75.75 0 01-1-.927l1.4-4.673H9a.75.75 0 000-1.5H4.32l-1.4-4.673a.75.75 0 01.185-.977z" />
                        </svg>
                        {t('organizer.events.publishCta')}
                      </button>
                    ) : event.status === 'published' ? (
                      <div className="flex items-center gap-2">
                        <span
                          className={[
                            'rounded-full border px-2.5 py-0.5 text-xs font-semibold',
                            statusPillTone(tournamentStatusSemantic('published'), 'light')
                              .className,
                          ].join(' ')}
                        >
                          {t(statusLabelKey('event', 'published'))}
                        </span>
                        <button
                          type="button"
                          onClick={() => void toggleVisibility(event)}
                          disabled={busyId === event.id}
                          className="text-xs font-medium text-muted underline-offset-2 hover:text-foreground-secondary hover:underline disabled:cursor-not-allowed disabled:opacity-60"
                          title={t('organizer.events.setDraft')}
                        >
                          {t('organizer.events.unpublish')}
                        </button>
                      </div>
                    ) : (
                      <span
                        className={[
                          'rounded-full border px-2.5 py-0.5 text-xs font-semibold',
                          statusPillTone(tournamentStatusSemantic(event.status), 'light').className,
                        ].join(' ')}
                      >
                        {statusLabel('event', event.status, t)}
                      </span>
                    )}
                  </DataTableCell>
                  <DataTableCell>
                    <div className="flex flex-wrap gap-2">
                      <input
                        ref={(el) => {
                          logoInputs.current[event.id] = el;
                        }}
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="hidden"
                        onChange={(ev: ChangeEvent<HTMLInputElement>) => {
                          const file = ev.target.files?.[0];
                          if (file) void uploadLogo(event.id, file);
                          ev.target.value = '';
                        }}
                      />
                      {/* The Event's page, at its settings: the name leads to that page too (1882). */}
                      <Button asChild size="sm" variant="back">
                        <Link href={`/org/${slug}/events/${event.id}${SETTINGS_HASH}`}>
                          {t('organizer.events.edit')}
                        </Link>
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="back"
                        disabled={busyId === event.id}
                        onClick={() => logoInputs.current[event.id]?.click()}
                      >
                        {t('organizer.events.uploadLogo')}
                      </Button>
                      {pendingDeletions.has(event.id) ? (
                        <div className="flex items-center gap-2">
                          <span className="inline-flex items-center rounded-full border border-warning/30 bg-warning/10 px-2.5 py-0.5 text-xs font-semibold text-warning">
                            {t('organizer.events.deletionPending')}
                          </span>
                          <Button
                            type="button"
                            size="sm"
                            variant="back"
                            disabled={busyId === event.id}
                            onClick={() => void cancelDeletionRequest(event)}
                          >
                            {t('organizer.deletionRequest.cancelRequest')}
                          </Button>
                        </div>
                      ) : deletionsUnread ? null : !allowsDirectHardDelete(event.eventKind) &&
                        (event.status === 'archived' || event.hasRecordedResults) ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="danger"
                          disabled={busyId === event.id}
                          onClick={() => setDeletionTarget(event)}
                        >
                          {t('organizer.deletionRequest.requestDeletion')}
                        </Button>
                      ) : (
                        // Test and club events delete directly even with
                        // results — no archive / deletion-request detour.
                        <Button
                          type="button"
                          size="sm"
                          variant="danger"
                          disabled={busyId === event.id}
                          onClick={() => setConfirmDelete(event)}
                        >
                          {t('organizer.events.hardDelete')}
                        </Button>
                      )}
                    </div>
                  </DataTableCell>
                </DataTableRow>
              ))}
            </tbody>
          </DataTable>
        )}
      </section>

      {confirmDelete && (
        <Modal
          open
          onClose={() => setConfirmDelete(null)}
          busy={busyId === confirmDelete.id}
          size="md"
          title={t('organizer.events.deleteTitle')}
          footer={
            <>
              <Button type="button" variant="cancel" onClick={() => setConfirmDelete(null)}>
                {t('common.cancel')}
              </Button>
              <Button
                type="button"
                variant="danger"
                loading={busyId === confirmDelete.id}
                onClick={() => void hardDeleteEvent()}
              >
                {t('organizer.events.confirmHardDelete')}
              </Button>
            </>
          }
        >
          <p className="text-sm text-foreground-secondary">
            {t('organizer.events.deleteWarning', { name: confirmDelete.name })}
          </p>
        </Modal>
      )}

      {deletionTarget && (
        <RequestDeletionModal
          targetType="event"
          targetId={deletionTarget.id}
          targetLabel={deletionTarget.name}
          archiveFirst={deletionTarget.status !== 'archived'}
          onSuccess={() => {
            setDeletionTarget(null);
            load();
          }}
          onClose={() => setDeletionTarget(null)}
        />
      )}
    </main>
  );
}

function formatDate(value: string, locale: AppLocale): string {
  if (!value) return '—';
  const date = new Date(value.includes('T') ? value : `${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(localeToBcp47(locale), {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}
