'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import {
  AdminPageHeader,
  Button,
  ConfirmDialog,
  DataTable,
  DataTableCell,
  DataTableHead,
  DataTableRow,
  RowActionButton,
  SortableHeader,
  rowActionClasses,
  StatusBadge,
  useSortableList,
  useToast,
  type SortableHeaderProps,
} from '@myclash/ui';
import { localeToBcp47 } from '@myclash/time';
import { slugFromName } from '@myclash/types';
import { useAddressFilters } from '@/hooks/useAddressFilters';
import { useI18n } from '@myclash/next-i18n/client';
import { apiRequest, failureMessage } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';
import { ReadFailed } from '@/components/ReadFailed';

interface OrgListItem {
  id: string;
  name: string;
  slug: string;
  status: 'active' | 'suspended';
  owner_email: string | null;
  owner_name: string | null;
  owner_username: string | null;
  member_count: number;
  event_count: number;
  created_at: string;
  last_activity: string | null;
  is_protected: boolean;
}

interface CreateOrganizationResult {
  organization: {
    id: string;
    name: string;
    slug: string;
    status: 'active' | 'suspended';
  };
  owner: {
    userId: string;
    email: string;
    created: boolean;
    temporaryPassword?: string;
  } | null;
  membership: {
    role: 'owner';
  } | null;
  magicLinkSent: boolean;
}

const STATUS_FILTERS = ['all', 'active', 'suspended'] as const;
type StatusFilter = (typeof STATUS_FILTERS)[number];

/** The status filter the address names; one the page does not know reads as every status. */
function readStatusFilter(raw: string): StatusFilter {
  return STATUS_FILTERS.find((status) => status === raw) ?? 'all';
}

const slugify = (value: string) => slugFromName(value, 50);

export default function AdminOrganizationsPage() {
  const { t, locale } = useI18n();
  const apiUrl = getPublicApiUrl();

  const [orgs, setOrgs] = useState<OrgListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filters, setFilters] = useAddressFilters({ q: '', status: 'all' });
  const search = filters.q;
  const statusFilter = readStatusFilter(filters.status);
  const [refreshKey, setRefreshKey] = useState(0);
  const [createOpen, setCreateOpen] = useState(false);
  const [createLoading, setCreateLoading] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createResult, setCreateResult] = useState<CreateOrganizationResult | null>(null);
  const [form, setForm] = useState<{
    name: string;
    slug: string;
    ownerEmail: string;
    ownerDisplayName: string;
    ownerUserId: string;
    ownerMode: 'new' | 'existing' | 'none';
    slugDetached: boolean;
  }>({
    name: '',
    slug: '',
    ownerEmail: '',
    ownerDisplayName: '',
    ownerUserId: '',
    ownerMode: 'new',
    slugDetached: false,
  });
  const toast = useToast();
  const [pendingAction, setPendingAction] = useState<{
    orgId: string;
    action: 'suspend' | 'approve' | 'delete';
  } | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [ownerSearch, setOwnerSearch] = useState('');
  const [ownerResults, setOwnerResults] = useState<
    Array<{ id: string; email?: string; display_name?: string | null }>
  >([]);
  const [ownerSearchLoading, setOwnerSearchLoading] = useState(false);
  const [ownerSearchError, setOwnerSearchError] = useState<string | null>(null);
  const [ownerSearchKey, setOwnerSearchKey] = useState(0);
  const [tempPasswordCopied, setTempPasswordCopied] = useState(false);

  useEffect(() => {
    if (form.ownerMode !== 'existing') return;
    const q = ownerSearch.trim();
    if (!q) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- clear stale search results when the query is emptied
      setOwnerResults([]);
      setOwnerSearchError(null);
      setOwnerSearchLoading(false);
      return;
    }
    const controller = new AbortController();
    setOwnerSearchLoading(true);
    const handle = setTimeout(() => {
      const params = new URLSearchParams({ q, perPage: '10' });
      void apiRequest<{
        users?: Array<{ id: string; email?: string; display_name?: string | null }>;
      }>(apiUrl, `/api/v1/admin/users?${params}`, { signal: controller.signal }).then((r) => {
        const message = r.ok
          ? null
          : failureMessage(r, t, t('admin.organizations.detail.accountSearchFailed'));
        // No message is the key typed after this one: its own search answers.
        if (!r.ok && !message) return;
        setOwnerResults(r.ok ? (r.data.users ?? []) : []);
        setOwnerSearchError(message);
        setOwnerSearchLoading(false);
      });
    }, 200);
    return () => {
      controller.abort();
      clearTimeout(handle);
    };
  }, [form.ownerMode, ownerSearch, ownerSearchKey, apiUrl, t]);

  const refresh = useCallback(() => setRefreshKey((k) => k + 1), []);

  useEffect(() => {
    let cancelled = false;

    const params = new URLSearchParams();
    if (search) params.set('q', search);
    if (statusFilter !== 'all') params.set('status', statusFilter);
    // Column sorting now runs client-side via `useSortableList` — the server
    // returns the default (created_at desc) order and we re-sort in memory.
    params.set('sortBy', 'created_at');
    params.set('order', 'desc');

    const controller = new AbortController();

    void apiRequest<OrgListItem[]>(apiUrl, `/api/v1/admin/organizations?${params}`, {
      signal: controller.signal,
    }).then((r) => {
      if (cancelled) return;
      if (r.ok) {
        setOrgs(r.data);
        setError(null);
        setLoading(false);
        return;
      }
      // A dead session and a missing platform role read the same to the guard,
      // and the same to the operator here — the call admin/backups makes.
      if (r.kind === 'unauthenticated') {
        setError(t('admin.organizations.accessDenied'));
        setLoading(false);
        return;
      }
      // No message is the unmount, or the search that replaced this read.
      const message = failureMessage(r, t, t('admin.organizations.loadError'));
      if (message) setError(message);
      setLoading(false);
    });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [apiUrl, search, statusFilter, refreshKey, t]);

  async function handleCreateSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCreateLoading(true);
    setCreateError(null);
    setCreateResult(null);

    try {
      const ownerPayload =
        form.ownerMode === 'existing'
          ? { ownerUserId: form.ownerUserId }
          : form.ownerMode === 'new'
            ? {
                ownerEmail: form.ownerEmail,
                ownerDisplayName: form.ownerDisplayName || undefined,
              }
            : {};
      const r = await apiRequest<CreateOrganizationResult>(apiUrl, '/api/v1/admin/organizations', {
        method: 'POST',
        body: { name: form.name, slug: form.slug, ...ownerPayload },
      });

      if (!r.ok) {
        if (r.kind === 'unauthenticated') {
          throw new Error(t('admin.organizations.create.accessDenied'));
        }
        // This request passes no signal, so the abort null cannot arrive; the
        // catch below still holds the generic sentence.
        const reason = failureMessage(r, t, t('admin.organizations.create.failed'));
        if (reason) throw new Error(reason);
        return;
      }

      setCreateResult(r.data);
      setForm({
        name: '',
        slug: '',
        ownerEmail: '',
        ownerDisplayName: '',
        ownerUserId: '',
        ownerMode: 'new',
        slugDetached: false,
      });
      setOwnerSearch('');
      setOwnerResults([]);
      setCreateOpen(false);
      refresh();
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : t('admin.organizations.create.failed'));
    } finally {
      setCreateLoading(false);
    }
  }

  function requestAction(orgId: string, action: 'suspend' | 'approve' | 'delete') {
    setPendingAction({ orgId, action });
  }

  async function performAction() {
    if (!pendingAction) return;
    const { orgId, action } = pendingAction;
    setActionBusy(true);
    try {
      const method = action === 'delete' ? 'DELETE' : 'PATCH';
      const path = `/api/v1/admin/organizations/${orgId}${action !== 'delete' ? `/${action}` : ''}`;
      const r = await apiRequest(apiUrl, path, { method });
      if (r.ok) {
        toast.success(t(`admin.organizations.actions.${action}`));
        setPendingAction(null);
        refresh();
        return;
      }
      // Used to report `actions.failed` whatever the API said, so an organiser
      // told that a suspend was refused was never told why.
      const message = failureMessage(r, t, t('admin.organizations.actions.failed'));
      if (message) toast.error(message);
    } finally {
      setActionBusy(false);
    }
  }

  const getOrgSortValue = useCallback((row: OrgListItem, key: string): unknown => {
    switch (key) {
      case 'name':
        return row.name;
      case 'slug':
        return row.slug;
      case 'status':
        return row.status;
      case 'created':
        return row.created_at;
      default:
        return null;
    }
  }, []);
  const {
    sorted: visibleOrgs,
    sortKey,
    direction,
    toggle,
  } = useSortableList(orgs, getOrgSortValue);

  /** Everything a sortable column header needs except its label. */
  const sortProps = (columnKey: string): Omit<SortableHeaderProps, 'label'> => ({
    columnKey,
    currentKey: sortKey,
    direction,
    onToggle: toggle,
    ariaSortAsc: t('admin.common.sortAscLabel'),
    ariaSortDesc: t('admin.common.sortDescLabel'),
  });

  return (
    <main className="mx-auto w-full max-w-[110rem] px-6 py-12 lg:px-8">
      <AdminPageHeader
        eyebrow={t('admin.organizations.eyebrow')}
        title={t('admin.organizations.title')}
        subtitle={t('admin.organizations.description')}
        actions={
          <Button
            variant={createOpen ? 'back' : 'primary'}
            onClick={() => setCreateOpen((value) => !value)}
          >
            {createOpen
              ? t('admin.organizations.create.close')
              : t('admin.organizations.create.open')}
          </Button>
        }
      />

      {createOpen && (
        <form
          onSubmit={(event) => {
            void handleCreateSubmit(event);
          }}
          className="mb-6 rounded-md border border-border bg-surface p-4 shadow-sm"
        >
          <div className="mb-4">
            <h2 className="font-display font-semibold text-lg sm:text-xl text-foreground">
              {t('admin.organizations.create.title')}
            </h2>
            <p className="text-sm text-muted">{t('admin.organizations.create.description')}</p>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <label className="block text-sm font-semibold text-foreground-secondary">
              {t('admin.organizations.create.name')}
              <input
                required
                minLength={2}
                maxLength={100}
                value={form.name}
                onChange={(event) => {
                  const name = event.target.value;
                  setForm((current) => ({
                    ...current,
                    name,
                    slug: current.slugDetached ? current.slug : slugify(name),
                  }));
                }}
                className="mt-1 w-full rounded-md border border-border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent/20"
              />
            </label>
            <label className="block text-sm font-semibold text-foreground-secondary">
              {t('admin.organizations.create.slug')}
              <input
                required
                minLength={3}
                maxLength={50}
                pattern="[a-z0-9-]+"
                value={form.slug}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    slug: slugify(event.target.value),
                    slugDetached: true,
                  }))
                }
                className="mt-1 w-full rounded-md border border-border px-3 py-2 font-mono text-sm focus:outline-none focus:ring-2 focus:ring-accent/20"
              />
            </label>
          </div>
          <div className="mt-4 border-t border-border pt-4">
            <div className="mb-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() =>
                  setForm((c) => ({
                    ...c,
                    ownerMode: 'new',
                    ownerUserId: '',
                  }))
                }
                className={`rounded-md px-3 py-1.5 text-xs font-semibold ${
                  form.ownerMode === 'new'
                    ? 'bg-strong text-strong-foreground'
                    : 'border border-border bg-surface text-foreground-secondary hover:bg-background'
                }`}
              >
                {t('admin.organizations.create.ownerMode.new')}
              </button>
              <button
                type="button"
                onClick={() =>
                  setForm((c) => ({
                    ...c,
                    ownerMode: 'existing',
                    ownerEmail: '',
                    ownerDisplayName: '',
                  }))
                }
                className={`rounded-md px-3 py-1.5 text-xs font-semibold ${
                  form.ownerMode === 'existing'
                    ? 'bg-strong text-strong-foreground'
                    : 'border border-border bg-surface text-foreground-secondary hover:bg-background'
                }`}
              >
                {t('admin.organizations.create.ownerMode.existing')}
              </button>
              <button
                type="button"
                onClick={() =>
                  setForm((c) => ({
                    ...c,
                    ownerMode: 'none',
                    ownerEmail: '',
                    ownerDisplayName: '',
                    ownerUserId: '',
                  }))
                }
                className={`rounded-md px-3 py-1.5 text-xs font-semibold ${
                  form.ownerMode === 'none'
                    ? 'bg-strong text-strong-foreground'
                    : 'border border-border bg-surface text-foreground-secondary hover:bg-background'
                }`}
              >
                {t('admin.organizations.create.ownerMode.none')}
              </button>
            </div>

            {form.ownerMode === 'none' ? (
              <p className="rounded-md border border-border bg-background px-3 py-2 text-xs text-foreground-secondary">
                {t('admin.organizations.create.ownerModeNoneHint')}
              </p>
            ) : form.ownerMode === 'new' ? (
              <div className="grid gap-4 md:grid-cols-2">
                <label className="block text-sm font-semibold text-foreground-secondary">
                  {t('admin.organizations.create.ownerEmail')}
                  <input
                    required
                    type="email"
                    value={form.ownerEmail}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, ownerEmail: event.target.value }))
                    }
                    className="mt-1 w-full rounded-md border border-border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent/20"
                  />
                </label>
                <label className="block text-sm font-semibold text-foreground-secondary">
                  {t('admin.organizations.create.ownerDisplayName')}
                  <input
                    minLength={2}
                    maxLength={100}
                    value={form.ownerDisplayName}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, ownerDisplayName: event.target.value }))
                    }
                    className="mt-1 w-full rounded-md border border-border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent/20"
                  />
                </label>
              </div>
            ) : (
              <div>
                <label className="block text-sm font-semibold text-foreground-secondary">
                  {t('admin.organizations.create.ownerSearch')}
                  <input
                    type="search"
                    value={ownerSearch}
                    onChange={(event) => {
                      setOwnerSearch(event.target.value);
                      setForm((c) => ({ ...c, ownerUserId: '' }));
                    }}
                    placeholder={t('admin.organizations.create.ownerSearchPlaceholder')}
                    className="mt-1 w-full rounded-md border border-border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent/20"
                  />
                </label>
                {ownerSearchLoading ? (
                  <p className="mt-2 text-xs text-muted">
                    {t('admin.organizations.detail.accountSearchLoading')}
                  </p>
                ) : null}
                {!ownerSearchLoading && ownerSearchError ? (
                  <div className="mt-2">
                    <ReadFailed
                      message={ownerSearchError}
                      onRetry={() => setOwnerSearchKey((k) => k + 1)}
                    />
                  </div>
                ) : null}
                {!ownerSearchLoading &&
                !ownerSearchError &&
                ownerSearch &&
                ownerResults.length === 0 ? (
                  <p className="mt-2 text-xs text-muted">
                    {t('admin.organizations.detail.noAccountMatches')}
                  </p>
                ) : null}
                {ownerResults.length > 0 ? (
                  <ul className="mt-2 max-h-48 overflow-y-auto rounded-md border border-border">
                    {ownerResults.map((u) => {
                      const selected = u.id === form.ownerUserId;
                      return (
                        <li key={u.id}>
                          <button
                            type="button"
                            onClick={() => setForm((c) => ({ ...c, ownerUserId: u.id }))}
                            className={`block w-full px-3 py-2 text-left text-sm transition ${
                              selected
                                ? 'bg-info/10 text-info'
                                : 'bg-surface hover:bg-background text-foreground-secondary'
                            }`}
                          >
                            <span className="block font-semibold">
                              {u.display_name?.trim() || u.email || u.id}
                            </span>
                            <span className="block text-xs text-muted">{u.email ?? u.id}</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                ) : null}
              </div>
            )}
          </div>
          {createError && (
            <div className="mt-4 rounded-md border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
              {createError}
            </div>
          )}
          <div className="mt-4 flex justify-end">
            <button
              type="submit"
              disabled={createLoading}
              className="rounded-md bg-accent px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-accent-hover disabled:cursor-wait disabled:opacity-70"
            >
              {createLoading
                ? t('admin.organizations.create.submitting')
                : t('admin.organizations.create.submit')}
            </button>
          </div>
        </form>
      )}

      {createResult && (
        <section className="mb-6 rounded-md border border-warning/30 bg-warning/10 p-4 text-sm text-foreground-secondary">
          <h2 className="font-display font-semibold text-lg sm:text-xl text-foreground">
            {t('admin.organizations.create.success')}
          </h2>
          <p className="mt-1">
            {t('admin.organizations.create.createdOrg', {
              name: createResult.organization.name,
              slug: createResult.organization.slug,
            })}
          </p>
          {createResult.owner ? (
            <>
              <dl className="mt-3 grid gap-2 sm:grid-cols-2">
                <div>
                  <dt className="text-xs font-semibold uppercase tracking-wider text-muted">
                    {t('admin.organizations.create.loginEmail')}
                  </dt>
                  <dd className="font-mono">{createResult.owner.email}</dd>
                </div>
                {createResult.owner.temporaryPassword ? (
                  <div>
                    <dt className="text-xs font-semibold uppercase tracking-wider text-muted">
                      {t('admin.organizations.create.temporaryPassword')}
                    </dt>
                    <dd className="mt-1 flex items-center gap-2">
                      <code className="rounded bg-surface px-2 py-1 font-mono text-sm border border-border">
                        {createResult.owner.temporaryPassword}
                      </code>
                      <button
                        type="button"
                        onClick={() => {
                          const password = createResult.owner?.temporaryPassword ?? '';
                          void navigator.clipboard.writeText(password).then(() => {
                            setTempPasswordCopied(true);
                            setTimeout(() => setTempPasswordCopied(false), 2000);
                          });
                        }}
                        className="rounded-md border border-border px-2 py-1 text-xs font-semibold text-foreground-secondary hover:bg-background"
                      >
                        {tempPasswordCopied
                          ? t('admin.organizations.create.copied')
                          : t('admin.organizations.create.copy')}
                      </button>
                    </dd>
                  </div>
                ) : (
                  <div>
                    <dt className="text-xs font-semibold uppercase tracking-wider text-muted">
                      {t('admin.organizations.create.existingAccountTitle')}
                    </dt>
                    <dd>{t('admin.organizations.create.existingAccount')}</dd>
                  </div>
                )}
              </dl>
              <p className="mt-3 text-foreground-secondary">
                {createResult.magicLinkSent
                  ? t('admin.organizations.create.magicLinkSent')
                  : t('admin.organizations.create.magicLinkFailed')}
              </p>
            </>
          ) : (
            <p className="mt-3 text-foreground-secondary">
              {t('admin.organizations.create.successNoOwner')}{' '}
              <Link
                href={`/admin/organizations/${createResult.organization.id}`}
                className="font-semibold text-accent underline"
              >
                /admin/organizations/{createResult.organization.id}
              </Link>
            </p>
          )}
          <p className="mt-1 text-foreground-secondary">
            {t('admin.organizations.create.orgUrl', {
              url: `/org/${createResult.organization.slug}`,
            })}
          </p>
        </section>
      )}

      <div className="mb-4 flex flex-wrap gap-3">
        <input
          aria-label={t('admin.organizations.searchPlaceholder')}
          type="search"
          placeholder={t('admin.organizations.searchPlaceholder')}
          value={search}
          onChange={(e) => setFilters({ q: e.target.value })}
          className="w-56 rounded-md border border-border px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-accent/30"
        />
        <select
          value={statusFilter}
          onChange={(e) => setFilters({ status: e.target.value })}
          className="rounded-md border border-border px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-accent/30"
        >
          <option value="all">{t('admin.organizations.status.all')}</option>
          <option value="active">{t('admin.organizations.status.active')}</option>
          <option value="suspended">{t('admin.organizations.status.suspended')}</option>
        </select>
      </div>

      {error && orgs.length > 0 && (
        <div className="mb-4 rounded-md border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
          {error}
        </div>
      )}

      {loading ? (
        <p className="text-sm text-muted">{t('admin.organizations.loading')}</p>
      ) : orgs.length === 0 ? (
        error ? (
          <ReadFailed message={error} onRetry={refresh} />
        ) : (
          <p className="text-sm text-muted">{t('admin.organizations.empty')}</p>
        )
      ) : (
        <DataTable>
          <DataTableHead>
            <DataTableCell as="th">
              <SortableHeader label={t('admin.organizations.table.name')} {...sortProps('name')} />
            </DataTableCell>
            <DataTableCell as="th">{t('admin.organizations.table.owner')}</DataTableCell>
            <DataTableCell as="th" className="text-center">
              {t('admin.organizations.table.members')}
            </DataTableCell>
            <DataTableCell as="th" className="text-center">
              {t('admin.organizations.table.events')}
            </DataTableCell>
            <DataTableCell as="th">
              <SortableHeader
                label={t('admin.organizations.table.status')}
                {...sortProps('status')}
              />
            </DataTableCell>
            <DataTableCell as="th">
              <SortableHeader
                label={t('admin.organizations.table.created')}
                {...sortProps('created')}
              />
            </DataTableCell>
            <DataTableCell as="th">{t('admin.organizations.table.actions')}</DataTableCell>
          </DataTableHead>
          <tbody>
            {visibleOrgs.map((org) => (
              <DataTableRow key={org.id}>
                <DataTableCell>
                  <Link
                    href={`/admin/organizations/${org.id}`}
                    className="font-medium text-accent hover:underline"
                  >
                    {org.name}
                  </Link>
                  <span className="ml-2 font-mono text-xs text-muted">{org.slug}</span>
                </DataTableCell>
                <DataTableCell className="text-foreground-secondary">
                  {org.owner_username || org.owner_email ? (
                    <>
                      <div className="font-medium text-foreground-secondary">
                        {org.owner_username ?? org.owner_email}
                      </div>
                      {org.owner_email && org.owner_email !== org.owner_username ? (
                        <div className="text-xs text-muted">{org.owner_email}</div>
                      ) : null}
                    </>
                  ) : (
                    <span className="text-xs italic text-muted">
                      {t('admin.organizations.create.noOwnerColumn')}
                    </span>
                  )}
                </DataTableCell>
                <DataTableCell className="text-center text-foreground-secondary tabular-nums">
                  {org.member_count}
                </DataTableCell>
                <DataTableCell className="text-center text-foreground-secondary tabular-nums">
                  {org.event_count}
                </DataTableCell>
                <DataTableCell>
                  <StatusBadge variant={org.status === 'active' ? 'active' : 'suspended'}>
                    {t(`admin.organizations.status.${org.status}`)}
                  </StatusBadge>
                </DataTableCell>
                <DataTableCell className="text-muted">
                  {new Date(org.created_at).toLocaleDateString(localeToBcp47(locale))}
                </DataTableCell>
                <DataTableCell>
                  <div className="flex gap-2">
                    <Link
                      href={`/admin/organizations/${org.id}/edit`}
                      className={rowActionClasses('edit')}
                    >
                      {t('admin.organizations.actions.edit')}
                    </Link>
                    {org.status === 'active' && !org.is_protected ? (
                      <RowActionButton
                        variant="warning"
                        onClick={() => {
                          requestAction(org.id, 'suspend');
                        }}
                      >
                        {t('admin.organizations.actions.suspend')}
                      </RowActionButton>
                    ) : org.status === 'suspended' ? (
                      <RowActionButton
                        variant="success"
                        onClick={() => {
                          requestAction(org.id, 'approve');
                        }}
                      >
                        {t('admin.organizations.actions.approve')}
                      </RowActionButton>
                    ) : null}
                    {org.is_protected ? (
                      <span className="inline-flex items-center px-2.5 text-xs font-medium text-muted">
                        {t('admin.organizations.actions.protected')}
                      </span>
                    ) : (
                      <RowActionButton
                        variant="danger"
                        onClick={() => {
                          requestAction(org.id, 'delete');
                        }}
                      >
                        {t('admin.organizations.actions.delete')}
                      </RowActionButton>
                    )}
                  </div>
                </DataTableCell>
              </DataTableRow>
            ))}
          </tbody>
        </DataTable>
      )}

      <ConfirmDialog
        cancelLabel={t('actions.cancel')}
        open={pendingAction !== null}
        onConfirm={() => void performAction()}
        onCancel={() => setPendingAction(null)}
        title={
          pendingAction
            ? t('admin.organizations.actions.confirm', {
                action: t(`admin.organizations.actions.${pendingAction.action}`),
              })
            : ''
        }
        confirmLabel={
          pendingAction
            ? t(`admin.organizations.actions.${pendingAction.action}`)
            : t('admin.organizations.actions.confirm', { action: '' })
        }
        danger={pendingAction?.action === 'delete' || pendingAction?.action === 'suspend'}
        busy={actionBusy}
      />
    </main>
  );
}
