'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import {
  DataTable,
  DataTableCell,
  DataTableHead,
  DataTableRow,
  Modal,
  useConfirm,
  NameButton,
  PromptDialog,
} from '@myclash/ui';
import { localeToBcp47, type AppLocale } from '@myclash/time';
import { useI18n } from '@myclash/next-i18n/client';
import { apiRequest, failureMessage, type ApiFailure, type ApiResult } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';
import { ReadFailed } from '@/components/ReadFailed';
import { AreaLeavesList, type AreaLeaves } from './_components/AreaLeaves';

interface VenueArea {
  id: string;
  name: string;
  sort_order: number;
  /** What removing the area would leave without one; from the club's venue list (O25). */
  leaves?: AreaLeaves;
}

// Venue lices share the area shape (id/name/sort_order).
type VenueLice = VenueArea;

interface VenueRow {
  id: string;
  organization_id: string;
  name: string;
  address: string | null;
  hosts_tournament: boolean;
  hosts_workshop: boolean;
  sort_order: number;
  venue_areas: VenueArea[] | null;
  venue_lices: VenueLice[] | null;
  /** Events that use this venue (via their lices / workshop sessions). */
  events: Array<{ id: string; name: string; slug: string }> | null;
}

/** Minimal event shape for the modal's "attach to event" checklist. */
interface OrgEventOption {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  status: string;
}

const apiUrl = getPublicApiUrl();

/** "22/05/2027" or "22/05/2027 - 23/05/2027"; '' when there are no dates. */
function formatEventDateRange(startDate: string, endDate: string, locale: AppLocale): string {
  const fmt = (iso: string): string => {
    if (!iso) return '';
    const d = new Date(iso.includes('T') ? iso : `${iso}T00:00:00`);
    return Number.isNaN(d.getTime())
      ? ''
      : d.toLocaleDateString(localeToBcp47(locale), {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
        });
  };
  const s = fmt(startDate);
  const e = fmt(endDate);
  if (s && e && s !== e) return `${s} - ${e}`;
  return s || e || '';
}

/**
 * Org-level venue catalogue. Venues belong to the operator's org and
 * can be reused across many of its events. Lices (for tournaments)
 * and workshop sessions (with optional areas) point at venues; this
 * page is where the operator manages the catalogue itself.
 */
export default function OrgVenuesPage() {
  const { t } = useI18n();

  const params = useParams<{ slug: string }>();
  const slug = params.slug ?? '';
  const { confirm, confirmDialog } = useConfirm();

  const [orgId, setOrgId] = useState<string | null>(null);
  // Null until read, both.
  const [venues, setVenues] = useState<VenueRow[] | null>(null);
  const [events, setEvents] = useState<OrgEventOption[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editing, setEditing] = useState<VenueRow | null>(null);
  /** What the name of a venue and its Edit button open. */
  const openVenue = (venue: VenueRow) => {
    setNotice(null);
    setEditing(venue);
  };
  const [creating, setCreating] = useState(false);

  // `apiRequest` never throws, so nothing here has a catch, and `failureMessage`
  // answers `null` for the abort the mount effect's own signal causes.
  const loadVenues = useCallback(
    async (id: string, signal?: AbortSignal) => {
      const r = await apiRequest<VenueRow[]>(apiUrl, `/api/v1/organizations/${id}/venues`, {
        signal,
      });
      if (r.ok) {
        setVenues(r.data);
        setLoadError(null);
        return;
      }
      const message = failureMessage(r, t, t('organizer.venues.loadError'));
      if (message) setLoadError(message);
    },
    [t],
  );

  // Org events power the modal's "attach to event" checklist. Non-fatal: if it
  // fails, the checklist says so. Archived events are hidden; most recent first.
  const loadEvents = useCallback(async (id: string, signal?: AbortSignal) => {
    const r = await apiRequest<Array<Record<string, unknown>>>(
      apiUrl,
      `/api/v1/organizations/${id}/events`,
      { signal },
    );
    if (!r.ok) return;
    setEvents(
      r.data
        .map((row) => ({
          id: String(row['id']),
          name: String(row['name'] ?? ''),
          startDate: String(row['startDate'] ?? row['start_date'] ?? ''),
          endDate: String(row['endDate'] ?? row['end_date'] ?? ''),
          status: String(row['status'] ?? 'draft'),
        }))
        .filter((e) => e.status !== 'archived')
        .sort((a, b) => (a.startDate < b.startDate ? 1 : a.startDate > b.startDate ? -1 : 0)),
    );
  }, []);

  useEffect(() => {
    if (!slug) return;
    const controller = new AbortController();
    void (async () => {
      setLoading(true);
      const r = await apiRequest<{ id: string }>(
        apiUrl,
        `/api/v1/organizations/slug/${encodeURIComponent(slug)}`,
        { signal: controller.signal },
      );
      if (!r.ok) {
        const message = failureMessage(r, t, t('organizer.venues.loadError'));
        // Aborted: the effect that replaced this one owns the loading flag now.
        if (!message) return;
        setLoadError(message);
        setLoading(false);
        return;
      }
      setOrgId(r.data.id);
      await Promise.all([
        loadVenues(r.data.id, controller.signal),
        loadEvents(r.data.id, controller.signal),
      ]);
      setLoading(false);
    })();
    return () => controller.abort();
  }, [slug, loadVenues, loadEvents, t, attempt]);

  const onDelete = async (venue: VenueRow) => {
    if (
      !(await confirm({
        confirmLabel: t('actions.confirm'),
        cancelLabel: t('actions.cancel'),
        title: t('organizer.venues.deleteConfirm').replace('{name}', venue.name),
        danger: true,
      }))
    )
      return;
    const r = await apiRequest(apiUrl, `/api/v1/venues/${venue.id}`, { method: 'DELETE' });
    if (!r.ok) {
      // A venue still holding matches or sessions comes back 409 with the
      // reason, so that case gets a fallback of its own for the server that
      // does not give one. Choosing the FALLBACK rather than reading `detail`
      // here keeps one reader of the body: a second one would have silently
      // missed the 5xx rule `failureMessage` gained on 2026-08-20.
      const fallback =
        r.kind === 'http' && r.status === 409
          ? t('organizer.venues.deleteInUse')
          : t('organizer.venues.deleteError');
      const message = failureMessage(r, t, fallback);
      if (message) setMessage(message);
      return;
    }
    if (orgId) await loadVenues(orgId);
  };

  return (
    <main className="mx-auto max-w-[110rem] p-8">
      <div className="mb-6 flex items-center justify-between gap-3">
        <div>
          <h1 className="font-display font-bold text-2xl sm:text-3xl">
            {t('organizer.venues.title')}
          </h1>
          <p className="text-muted text-sm mt-1">{t('organizer.venues.description')}</p>
        </div>
        <button
          type="button"
          onClick={() => {
            setNotice(null);
            setCreating(true);
          }}
          disabled={loading || !venues}
          className="rounded-lg bg-accent px-3 py-2 text-sm font-semibold text-accent-foreground hover:bg-accent-hover disabled:opacity-50"
        >
          + {t('organizer.venues.newVenue')}
        </button>
      </div>

      {message && (
        <div className="mb-4 rounded-md border border-warning/30 bg-warning/10 px-4 py-2 text-sm text-warning">
          {message}
        </div>
      )}

      {notice && (
        <div className="mb-4 rounded-md border border-warning/30 bg-warning/10 px-4 py-2 text-sm text-warning">
          {notice}
        </div>
      )}

      {loadError && !loading && (
        <div className="mb-4">
          <ReadFailed message={loadError} onRetry={() => setAttempt((n) => n + 1)} />
        </div>
      )}

      {loading ? (
        <p className="text-sm text-muted">{t('admin.leagues.loading')}</p>
      ) : !venues ? null : venues.length === 0 ? (
        <p className="text-sm text-muted">{t('organizer.venues.empty')}</p>
      ) : (
        <DataTable>
          <DataTableHead>
            <DataTableCell as="th">{t('organizer.venues.name')}</DataTableCell>
            <DataTableCell as="th">{t('organizer.venues.address')}</DataTableCell>
            <DataTableCell as="th">{t('organizer.venues.hosts')}</DataTableCell>
            <DataTableCell as="th" className="text-center">
              {t('organizer.venues.areas')}
            </DataTableCell>
            <DataTableCell as="th">{t('organizer.venues.eventsColumn')}</DataTableCell>
            <DataTableCell as="th" className="text-right">
              {t('organizer.venues.actions')}
            </DataTableCell>
          </DataTableHead>
          <tbody>
            {venues.map((v) => (
              <DataTableRow key={v.id}>
                <DataTableCell className="font-medium text-foreground">
                  <NameButton onClick={() => openVenue(v)}>{v.name}</NameButton>
                </DataTableCell>
                <DataTableCell className="text-foreground-secondary">
                  {v.address ?? '—'}
                </DataTableCell>
                <DataTableCell>
                  <div className="flex flex-wrap gap-1">
                    {v.hosts_tournament && (
                      <span className="rounded-full bg-info/10 px-2 py-0.5 text-xs font-semibold text-info">
                        {t('organizer.venues.tournamentBadge')}
                      </span>
                    )}
                    {v.hosts_workshop && (
                      <span className="rounded-full bg-success/10 px-2 py-0.5 text-xs font-semibold text-success">
                        {t('organizer.venues.workshopBadge')}
                      </span>
                    )}
                  </div>
                </DataTableCell>
                <DataTableCell className="text-center text-foreground-secondary tabular-nums">
                  {v.venue_areas?.length ?? 0}
                </DataTableCell>
                <DataTableCell>
                  {v.events && v.events.length > 0 ? (
                    <div className="flex flex-wrap gap-1">
                      {v.events.map((ev) => (
                        <span
                          key={ev.id}
                          className="rounded-full bg-background px-2 py-0.5 text-xs text-foreground-secondary"
                        >
                          {ev.name}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <span className="text-muted">—</span>
                  )}
                </DataTableCell>
                <DataTableCell className="text-right">
                  <button
                    type="button"
                    onClick={() => openVenue(v)}
                    className="text-xs rounded-md border border-border px-2.5 py-1 hover:bg-background mr-2"
                  >
                    {t('organizer.venues.edit')}
                  </button>
                  <button
                    type="button"
                    onClick={() => void onDelete(v)}
                    className="text-xs rounded-md border border-danger/30 px-2.5 py-1 text-danger hover:bg-danger/10"
                  >
                    {t('organizer.venues.delete')}
                  </button>
                </DataTableCell>
              </DataTableRow>
            ))}
          </tbody>
        </DataTable>
      )}

      {creating && orgId && (
        <VenueFormModal
          orgId={orgId}
          venue={null}
          events={events}
          onRetryEvents={() => void loadEvents(orgId)}
          onClose={() => setCreating(false)}
          onSaved={async (msg) => {
            setCreating(false);
            setNotice(msg ?? null);
            if (orgId) await loadVenues(orgId);
          }}
        />
      )}

      {editing && orgId && (
        <VenueFormModal
          orgId={orgId}
          venue={editing}
          events={events}
          onRetryEvents={() => void loadEvents(orgId)}
          onClose={() => setEditing(null)}
          onSaved={async (msg) => {
            setEditing(null);
            setNotice(msg ?? null);
            if (orgId) await loadVenues(orgId);
          }}
        />
      )}
      {confirmDialog}
    </main>
  );
}

// ── Create / edit modal ─────────────────────────────────────────────────────

/** Next auto-numbered default name, mirroring the new-event wizard's lice naming
 *  so the operator can just click "Add" instead of typing each name. */
const nextLiceName = (count: number) => `Lice ${count + 1}`;
const nextAreaName = (count: number) => `Area ${count + 1}`;

/**
 * The modal throws a failed request into `save()`'s one catch, so it needs the
 * reason as a string. Reading it used to be this file's own copy of the
 * problem+json body parser — the third in the repo; `apiRequest` reports it now.
 *
 * `failureMessage` answers `null` for an aborted request, which has no reason to
 * give. The empty message then lands on `save()`'s existing generic fallback
 * rather than showing the operator a blank alert.
 */
function failureReason(failure: ApiFailure, t: (key: string) => string): string {
  return failureMessage(failure, t) ?? '';
}

interface VenueFormModalProps {
  orgId: string;
  venue: VenueRow | null;
  events: OrgEventOption[] | null;
  onRetryEvents: () => void;
  onClose: () => void;
  onSaved: (message?: string) => void | Promise<void>;
}

function VenueFormModal({
  orgId,
  venue,
  events,
  onRetryEvents,
  onClose,
  onSaved,
}: VenueFormModalProps) {
  const { locale, t } = useI18n();
  const { confirm, confirmDialog } = useConfirm();
  const isEdit = venue !== null;
  const [name, setName] = useState(venue?.name ?? '');
  const [address, setAddress] = useState(venue?.address ?? '');
  // Don't pre-select either host on a brand-new venue — the operator picks
  // what the venue actually hosts, which reveals the lices / areas editors.
  const [hostsTournament, setHostsTournament] = useState(venue?.hosts_tournament ?? false);
  const [hostsWorkshop, setHostsWorkshop] = useState(venue?.hosts_workshop ?? false);
  const [areas, setAreas] = useState<VenueArea[]>(venue?.venue_areas ?? []);
  const [newArea, setNewArea] = useState(nextAreaName(venue?.venue_areas?.length ?? 0));
  const [lices, setLices] = useState<VenueLice[]>(venue?.venue_lices ?? []);
  const [newLice, setNewLice] = useState(nextLiceName(venue?.venue_lices?.length ?? 0));
  // Events this venue is attached to. Seeded from the venue's current (effective)
  // events; ticking/unticking attaches/detaches on save.
  const [selectedEventIds, setSelectedEventIds] = useState<string[]>(
    venue?.events?.map((e) => e.id) ?? [],
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A ref, not state: two presses in one tick would both read the state before it changes.
  const adding = useRef(false);

  const toggleEvent = (id: string) =>
    setSelectedEventIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );

  /**
   * Reconcile this venue's event attachments. The only API is the per-event
   * replace-all `PUT /events/:id/venues`, so for each changed event we GET its
   * current venue ids, add/remove this venue, and PUT the full list. Detach is
   * safe-guarded server-side (a venue with matches/sessions is kept and reported
   * in `blocked`). Returns a human message if any detach was blocked.
   */
  const reconcileEvents = async (venueId: string): Promise<string | undefined> => {
    const initial = new Set(venue?.events?.map((e) => e.id) ?? []);
    const selected = new Set(selectedEventIds);
    const changed = [
      ...[...selected].filter((id) => !initial.has(id)), // attach
      ...[...initial].filter((id) => !selected.has(id)), // detach
    ];
    if (changed.length === 0) return undefined;

    const blockedIds = await Promise.all(
      changed.map(async (eventId) => {
        const attach = selected.has(eventId);
        const listRes = await apiRequest<Array<{ id: string }>>(
          apiUrl,
          `/api/v1/events/${eventId}/venues`,
        );
        if (!listRes.ok) throw new Error(failureReason(listRes, t));
        const currentIds = listRes.data.map((v) => v.id);
        const venueIds = attach
          ? Array.from(new Set([...currentIds, venueId]))
          : currentIds.filter((id) => id !== venueId);
        const putRes = await apiRequest<{ blocked?: Array<{ venueId: string }> }>(
          apiUrl,
          `/api/v1/events/${eventId}/venues`,
          { method: 'PUT', body: { venueIds } },
        );
        if (!putRes.ok) throw new Error(failureReason(putRes, t));
        return (putRes.data.blocked ?? []).some((b) => b.venueId === venueId) ? eventId : null;
      }),
    );

    const blockedNames = blockedIds
      .filter((id): id is string => id !== null)
      .map((id) => events?.find((e) => e.id === id)?.name ?? id);
    return blockedNames.length > 0
      ? t('organizer.venues.eventsBlocked').replace('{events}', blockedNames.join(', '))
      : undefined;
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const fields = {
        name: name.trim(),
        address: address.trim() || null,
        hostsTournament,
        hostsWorkshop,
      };
      let venueId: string;
      if (isEdit) {
        const res = await apiRequest(apiUrl, `/api/v1/venues/${venue!.id}`, {
          method: 'PATCH',
          body: fields,
        });
        if (!res.ok) throw new Error(failureReason(res, t));
        venueId = venue!.id;
      } else {
        const res = await apiRequest<{ id: string }>(
          apiUrl,
          `/api/v1/organizations/${orgId}/venues`,
          { method: 'POST', body: fields },
        );
        if (!res.ok) throw new Error(failureReason(res, t));
        const created = res.data;
        venueId = created.id;
        // Persist the lices/areas buffered during creation now that the venue
        // has an id (only for the hosts the operator actually enabled). Each
        // POST is checked so a failure surfaces its real reason instead of
        // silently dropping the lice/area.
        if (hostsTournament) {
          await Promise.all(
            lices.map(async (lice, index) => {
              const r = await apiRequest(apiUrl, `/api/v1/venues/${created.id}/lices`, {
                method: 'POST',
                body: { name: lice.name.trim(), sortOrder: index },
              });
              if (!r.ok) throw new Error(failureReason(r, t));
            }),
          );
        }
        if (hostsWorkshop) {
          await Promise.all(
            areas.map(async (area, index) => {
              const r = await apiRequest(apiUrl, `/api/v1/venues/${created.id}/areas`, {
                method: 'POST',
                body: { name: area.name.trim(), sortOrder: index },
              });
              if (!r.ok) throw new Error(failureReason(r, t));
            }),
          );
        }
      }
      // Attach/detach events last, so a tournament venue's lice catalogue exists
      // before an event seeds its lices from it.
      const blockedMsg = await reconcileEvents(venueId);
      await onSaved(blockedMsg);
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : t('organizer.venues.saveError'));
    } finally {
      setSaving(false);
    }
  };

  // Add/remove work in both modes: in EDIT they hit the API immediately; in
  // CREATE they buffer locally (temp id) and get persisted on save(). A refusal
  // says why inside the window (O25), and the next write that lands clears it.
  const landed = <T,>(res: ApiResult<T>): res is { ok: true; data: T } => {
    setError(res.ok ? null : failureReason(res, t) || t('organizer.venues.saveError'));
    return res.ok;
  };

  const addArea = async () => {
    const value = newArea.trim();
    if (!value) return;
    if (!isEdit) {
      setAreas([...areas, { id: crypto.randomUUID(), name: value, sort_order: areas.length }]);
      setNewArea(nextAreaName(areas.length + 1));
      return;
    }
    const res = await apiRequest<VenueArea>(apiUrl, `/api/v1/venues/${venue!.id}/areas`, {
      method: 'POST',
      body: { name: value },
    });
    if (!landed(res)) return;
    setAreas([...areas, res.data]);
    setNewArea(nextAreaName(areas.length + 1));
  };

  // Removing an area unlinks the pistes and sessions it holds: it asks first, naming them
  // (O25). One the window has only buffered holds nothing, and goes at once.
  const removeArea = async (area: VenueArea) => {
    if (!isEdit) {
      setAreas(areas.filter((a) => a.id !== area.id));
      return;
    }
    const sure = await confirm({
      title: t('organizer.venues.removeAreaPrompt', { name: area.name }),
      description: <AreaLeavesList leaves={area.leaves} />,
      confirmLabel: t('organizer.venues.removeArea'),
      cancelLabel: t('common.cancel'),
      danger: true,
    });
    if (!sure) return;
    const res = await apiRequest(apiUrl, `/api/v1/venue-areas/${area.id}`, { method: 'DELETE' });
    if (landed(res)) setAreas(areas.filter((a) => a.id !== area.id));
  };

  const addLice = async () => {
    const value = newLice.trim();
    if (!value) return;
    if (!isEdit) {
      setLices([...lices, { id: crypto.randomUUID(), name: value, sort_order: lices.length }]);
      setNewLice(nextLiceName(lices.length + 1));
      return;
    }
    const res = await apiRequest<VenueLice>(apiUrl, `/api/v1/venues/${venue!.id}/lices`, {
      method: 'POST',
      body: { name: value },
    });
    if (!landed(res)) return;
    setLices([...lices, res.data]);
    setNewLice(nextLiceName(lices.length + 1));
  };

  /** The piste or the area being given a new name. */
  const [renamed, setRenamed] = useState<{
    kind: 'lice' | 'area';
    id: string;
    name: string;
  } | null>(null);
  const rename = async (name: string) => {
    if (!renamed) return;
    const { kind, id } = renamed;
    // One the window has only buffered is sent with its venue.
    const ok =
      !isEdit ||
      landed(
        await apiRequest(
          apiUrl,
          kind === 'lice' ? `/api/v1/venue-lices/${id}` : `/api/v1/venue-areas/${id}`,
          {
            method: 'PATCH',
            body: { name },
          },
        ),
      );
    setRenamed(null);
    if (!ok) return;
    const named = <T extends { id: string }>(items: T[]) =>
      items.map((item) => (item.id === id ? { ...item, name } : item));
    if (kind === 'lice') setLices(named(lices));
    else setAreas(named(areas));
  };

  const removeLice = async (liceId: string) => {
    if (!isEdit) {
      setLices(lices.filter((l) => l.id !== liceId));
      return;
    }
    const res = await apiRequest(apiUrl, `/api/v1/venue-lices/${liceId}`, { method: 'DELETE' });
    if (landed(res)) setLices(lices.filter((l) => l.id !== liceId));
  };

  /** Enter in a "new piste" or "new area" field adds it, as its button does (O25). */
  const enterAdds = (add: () => Promise<void>) => (event: React.KeyboardEvent) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    // One add at a time: a held or doubled Enter must not send the same name twice.
    if (event.repeat || adding.current) return;
    adding.current = true;
    void add().finally(() => {
      adding.current = false;
    });
  };

  return (
    <Modal
      open
      onClose={onClose}
      busy={saving}
      size="md"
      title={isEdit ? t('organizer.venues.editVenueTitle') : t('organizer.venues.newVenueTitle')}
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="rounded-md border border-border px-4 py-2 text-sm font-semibold text-foreground-secondary hover:bg-background disabled:opacity-50"
          >
            {t('organizer.venues.cancel')}
          </button>
          <button
            type="button"
            onClick={() => void save()}
            disabled={saving || !name.trim()}
            className="rounded-md bg-accent px-5 py-2 text-sm font-semibold text-accent-foreground hover:bg-accent-hover disabled:opacity-50"
          >
            {saving ? t('organizer.venues.saving') : t('organizer.venues.save')}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <label className="grid gap-1 text-sm font-medium">
          {t('organizer.venues.name')}
          <input
            value={name}
            onChange={(ev) => setName(ev.target.value)}
            disabled={saving}
            className="rounded-md border border-border px-3 py-2 text-sm font-normal"
            maxLength={200}
            required
          />
        </label>

        <label className="grid gap-1 text-sm font-medium">
          {t('organizer.venues.address')}
          <input
            value={address}
            onChange={(ev) => setAddress(ev.target.value)}
            disabled={saving}
            className="rounded-md border border-border px-3 py-2 text-sm font-normal"
            maxLength={500}
            placeholder={t('organizer.venues.addressPlaceholder')}
          />
        </label>

        <fieldset className="grid gap-2 text-sm font-medium">
          <legend>{t('organizer.venues.hosts')}</legend>
          <label className="flex items-center gap-2 font-normal">
            <input
              type="checkbox"
              checked={hostsTournament}
              onChange={(ev) => setHostsTournament(ev.target.checked)}
              disabled={saving}
            />
            {t('organizer.venues.tournamentBadge')}
          </label>
          <label className="flex items-center gap-2 font-normal">
            <input
              type="checkbox"
              checked={hostsWorkshop}
              onChange={(ev) => setHostsWorkshop(ev.target.checked)}
              disabled={saving}
            />
            {t('organizer.venues.workshopBadge')}
          </label>
        </fieldset>

        {hostsTournament && (
          <div className="grid gap-2 text-sm font-medium">
            <span>{t('organizer.venues.licesSection')}</span>
            <p className="text-xs font-normal text-muted">{t('organizer.venues.licesHelp')}</p>
            <ul className="space-y-1">
              {lices.map((lice) => (
                <li
                  key={lice.id}
                  className="flex items-center justify-between rounded border border-border px-3 py-1 text-sm font-normal"
                >
                  <NameButton onClick={() => setRenamed({ kind: 'lice', ...lice })}>
                    {lice.name}
                  </NameButton>
                  <button
                    type="button"
                    onClick={() => void removeLice(lice.id)}
                    className="text-xs text-danger hover:underline"
                  >
                    {t('organizer.venues.removeLice')}
                  </button>
                </li>
              ))}
            </ul>
            <div className="flex gap-2">
              <input
                aria-label={t('organizer.fieldNames.newPisteName')}
                value={newLice}
                onChange={(ev) => setNewLice(ev.target.value)}
                onKeyDown={enterAdds(addLice)}
                placeholder={t('organizer.venues.newLicePlaceholder')}
                className="flex-1 rounded-md border border-border px-3 py-1.5 text-sm font-normal"
              />
              <button
                type="button"
                onClick={() => void addLice()}
                disabled={!newLice.trim()}
                className="rounded-md border border-border px-3 py-1.5 text-sm font-semibold hover:bg-background disabled:opacity-50"
              >
                {t('organizer.venues.addLice')}
              </button>
            </div>
          </div>
        )}

        {hostsWorkshop && (
          <div className="grid gap-2 text-sm font-medium">
            <span>{t('organizer.venues.areasSection')}</span>
            <p className="text-xs font-normal text-muted">{t('organizer.venues.areasHelp')}</p>
            <ul className="space-y-1">
              {areas.map((area) => (
                <li
                  key={area.id}
                  className="flex items-center justify-between rounded border border-border px-3 py-1 text-sm font-normal"
                >
                  <NameButton onClick={() => setRenamed({ kind: 'area', ...area })}>
                    {area.name}
                  </NameButton>
                  <button
                    type="button"
                    onClick={() => void removeArea(area)}
                    className="text-xs text-danger hover:underline"
                  >
                    {t('organizer.venues.removeArea')}
                  </button>
                </li>
              ))}
            </ul>
            <div className="flex gap-2">
              <input
                aria-label={t('organizer.fieldNames.newAreaName')}
                value={newArea}
                onChange={(ev) => setNewArea(ev.target.value)}
                onKeyDown={enterAdds(addArea)}
                placeholder={t('organizer.venues.newAreaPlaceholder')}
                className="flex-1 rounded-md border border-border px-3 py-1.5 text-sm font-normal"
              />
              <button
                type="button"
                onClick={() => void addArea()}
                disabled={!newArea.trim()}
                className="rounded-md border border-border px-3 py-1.5 text-sm font-semibold hover:bg-background disabled:opacity-50"
              >
                {t('organizer.venues.addArea')}
              </button>
            </div>
          </div>
        )}

        <PromptDialog
          open={renamed !== null}
          title={t(
            renamed?.kind === 'area'
              ? 'organizer.venues.renameArea'
              : 'organizer.venues.renameLice',
          )}
          initialValue={renamed?.name ?? ''}
          confirmLabel={t('actions.save')}
          cancelLabel={t('common.cancel')}
          onConfirm={(name) => void rename(name.trim())}
          onCancel={() => setRenamed(null)}
        />

        <div className="grid gap-2 text-sm font-medium">
          <span>{t('organizer.venues.eventsSection')}</span>
          <p className="text-xs font-normal text-muted">{t('organizer.venues.eventsHelp')}</p>
          {!events ? (
            <ReadFailed message={t('organizer.venues.eventsUnread')} onRetry={onRetryEvents} />
          ) : events.length === 0 ? (
            <p className="text-xs font-normal text-muted">{t('organizer.venues.noEvents')}</p>
          ) : (
            <ul className="max-h-40 space-y-1 overflow-y-auto">
              {events.map((ev) => {
                const range = formatEventDateRange(ev.startDate, ev.endDate, locale);
                return (
                  <li key={ev.id}>
                    <label className="flex items-center gap-2 rounded border border-border px-3 py-1 text-sm font-normal">
                      <input
                        type="checkbox"
                        checked={selectedEventIds.includes(ev.id)}
                        onChange={() => toggleEvent(ev.id)}
                        disabled={saving}
                      />
                      <span className="flex-1 truncate">{ev.name}</span>
                      {range && <span className="shrink-0 text-xs text-muted">{range}</span>}
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {error && (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        )}
      </div>
      {confirmDialog}
    </Modal>
  );
}
