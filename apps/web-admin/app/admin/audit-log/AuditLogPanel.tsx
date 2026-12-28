'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { apiRequest, failureMessage } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';
import { ReadFailed } from '@/components/ReadFailed';
import type { AuditLogEntry } from './audit-entry';
import { AuditEntryPanel } from './AuditEntryPanel';
import { AuditLogTable } from './AuditLogTable';
import { useEntrySelection } from './use-entry-selection';

interface AuditLogResponse {
  items: AuditLogEntry[];
  total: number;
  page: number;
  perPage: number;
  totalPages: number;
}

interface AuditFilters {
  actor: string;
  action: string;
  entityType: string;
  from: string;
  to: string;
}

const emptyFilters: AuditFilters = {
  actor: '',
  action: '',
  entityType: '',
  from: '',
  to: '',
};

function appendFilter(params: URLSearchParams, key: keyof AuditFilters, value: string) {
  const trimmed = value.trim();
  if (trimmed) params.set(key, trimmed);
}

function buildParams(filters: AuditFilters, page?: number, perPage?: number): string {
  const params = new URLSearchParams();
  appendFilter(params, 'actor', filters.actor);
  appendFilter(params, 'action', filters.action);
  appendFilter(params, 'entityType', filters.entityType);
  appendFilter(params, 'from', filters.from);
  appendFilter(params, 'to', filters.to);
  // The days are the reader's own, as the times in the list are.
  if (filters.from || filters.to) {
    params.set('timezone', Intl.DateTimeFormat().resolvedOptions().timeZone);
  }
  if (page) params.set('page', String(page));
  if (perPage) params.set('perPage', String(perPage));
  const query = params.toString();
  return query ? `?${query}` : '';
}

export function AuditLogPanel() {
  const { t } = useI18n();
  const apiUrl = getPublicApiUrl();

  const [draftFilters, setDraftFilters] = useState<AuditFilters>(emptyFilters);
  const [appliedFilters, setAppliedFilters] = useState<AuditFilters>(emptyFilters);
  const [response, setResponse] = useState<AuditLogResponse>({
    items: [],
    total: 0,
    page: 1,
    perPage: 50,
    totalPages: 1,
  });
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(50);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  /** Bumped by Retry, so the page is read again. */
  const [reloadToken, setReloadToken] = useState(0);
  const selection = useEntrySelection(response.items);

  const queryString = useMemo(
    () => buildParams(appliedFilters, page, perPage),
    [appliedFilters, page, perPage],
  );
  const exportHref = useMemo(
    () => `${apiUrl}/api/v1/admin/audit-log/export.csv${buildParams(appliedFilters)}`,
    [apiUrl, appliedFilters],
  );

  const updateDraft = useCallback((key: keyof AuditFilters, value: string) => {
    setDraftFilters((current) => ({ ...current, [key]: value }));
  }, []);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();

    void apiRequest<AuditLogResponse>(apiUrl, `/api/v1/admin/audit-log${queryString}`, {
      signal: controller.signal,
    }).then((r) => {
      if (cancelled) return;
      if (r.ok) {
        setResponse(r.data);
        setError(null);
        setLoading(false);
        return;
      }
      // Losing the session and lacking the platform role read the same to a
      // guard; on this screen they read the same to the operator too, and the
      // server's own words for it name no tier. Same ruling as admin/backups.
      if (r.kind === 'unauthenticated') {
        setError(t('admin.auditLog.accessDenied'));
        setLoading(false);
        return;
      }
      const message = failureMessage(r, t, t('admin.auditLog.loadError'));
      if (message) {
        setError(message);
        setLoading(false);
      }
    });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [apiUrl, queryString, t, reloadToken]);

  function applyFilters() {
    setLoading(true);
    setPage(1);
    setAppliedFilters(draftFilters);
  }

  function clearFilters() {
    setLoading(true);
    setDraftFilters(emptyFilters);
    setAppliedFilters(emptyFilters);
    setPage(1);
  }

  // A read that failed with nothing on screen: no "no entry", and no total of 0 either.
  const unread = error !== null && response.items.length === 0;

  return (
    <>
      <div className="mb-6 flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <p className="text-muted text-sm">{t('admin.auditLog.subtitle')}</p>
        <a
          href={exportHref}
          className="inline-flex items-center justify-center rounded-md border border-border px-4 py-2 text-sm font-medium hover:bg-background"
        >
          {t('admin.auditLog.exportCsv')}
        </a>
      </div>

      {error && !unread && (
        <div className="bg-danger/10 border border-danger/30 text-danger rounded-md px-4 py-3 mb-4 text-sm">
          {error}
        </div>
      )}

      <section className="border border-border rounded-lg p-4 mb-5">
        <div className="grid gap-3 lg:grid-cols-[1fr_180px_160px_150px_150px]">
          <input
            aria-label={t('admin.auditLog.filters.actorPlaceholder')}
            value={draftFilters.actor}
            onChange={(event) => updateDraft('actor', event.target.value)}
            placeholder={t('admin.auditLog.filters.actorPlaceholder')}
            className="border border-border rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent/30"
          />
          <input
            aria-label={t('admin.auditLog.filters.actionPlaceholder')}
            value={draftFilters.action}
            onChange={(event) => updateDraft('action', event.target.value)}
            placeholder={t('admin.auditLog.filters.actionPlaceholder')}
            className="border border-border rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent/30"
          />
          <input
            aria-label={t('admin.auditLog.filters.entityTypePlaceholder')}
            value={draftFilters.entityType}
            onChange={(event) => updateDraft('entityType', event.target.value)}
            placeholder={t('admin.auditLog.filters.entityTypePlaceholder')}
            className="border border-border rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent/30"
          />
          <input
            type="date"
            value={draftFilters.from}
            onChange={(event) => updateDraft('from', event.target.value)}
            className="border border-border rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent/30"
          />
          <input
            type="date"
            value={draftFilters.to}
            onChange={(event) => updateDraft('to', event.target.value)}
            className="border border-border rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent/30"
          />
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            onClick={applyFilters}
            className="bg-accent hover:bg-accent-hover text-white font-semibold py-2 px-4 rounded-md text-sm"
          >
            {t('admin.auditLog.filters.applyButton')}
          </button>
          <button
            onClick={clearFilters}
            className="border border-border hover:bg-background py-2 px-4 rounded-md text-sm"
          >
            {t('admin.auditLog.filters.clearButton')}
          </button>
          <label className="ml-auto flex items-center gap-2 text-sm text-foreground-secondary">
            {t('admin.auditLog.filters.rowsLabel')}
            <select
              value={perPage}
              onChange={(event) => {
                setLoading(true);
                setPerPage(Number(event.target.value));
                setPage(1);
              }}
              className="border border-border rounded-md px-2 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent/30"
            >
              <option value={25}>25</option>
              <option value={50}>50</option>
              <option value={100}>100</option>
            </select>
          </label>
        </div>
      </section>

      <div className="mb-3 flex items-center justify-between text-sm text-muted">
        <span>
          {loading
            ? t('admin.auditLog.pagination.loading')
            : !unread &&
              t('admin.auditLog.pagination.summary', {
                total: response.total,
                page: response.page,
                totalPages: response.totalPages,
              })}
        </span>
        <div className="flex gap-2">
          <button
            onClick={() => {
              setLoading(true);
              setPage((current) => Math.max(1, current - 1));
            }}
            disabled={loading || response.page <= 1}
            className="border border-border rounded-md px-3 py-1.5 disabled:opacity-40 hover:bg-background"
          >
            {t('admin.auditLog.pagination.previous')}
          </button>
          <button
            onClick={() => {
              setLoading(true);
              setPage((current) => Math.min(response.totalPages, current + 1));
            }}
            disabled={loading || response.page >= response.totalPages}
            className="border border-border rounded-md px-3 py-1.5 disabled:opacity-40 hover:bg-background"
          >
            {t('admin.auditLog.pagination.next')}
          </button>
        </div>
      </div>

      {response.items.length === 0 && !loading ? (
        error ? (
          <ReadFailed message={error} onRetry={() => setReloadToken((n) => n + 1)} />
        ) : (
          <p className="text-muted text-sm">{t('admin.auditLog.empty')}</p>
        )
      ) : (
        <AuditLogTable
          items={response.items}
          selectedId={selection.entry?.id ?? null}
          onOpen={selection.open}
        />
      )}
      <AuditEntryPanel selection={selection} />
    </>
  );
}
