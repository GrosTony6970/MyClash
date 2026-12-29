'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FEATURE_FLAG_REGISTRY,
  type FeatureFlagDefinition,
  type FeatureFlagGroup,
  type MaintenanceBannerSeverity,
} from '@myclash/feature-flags';
import { AdminPageHeader, refreshRuntimeFlags } from '@myclash/ui';
import { localeToBcp47, type AppLocale } from '@myclash/time';
import { useI18n } from '@myclash/next-i18n/client';
import { apiRequest, failureMessage } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';
import { ReadFailed } from '@/components/ReadFailed';
import { TimeSimulationControls } from './TimeSimulationControls';
import {
  buildTimeSimPayload,
  isoToLocalInput,
  readSimulatedNowIso,
  readTimeSimMode,
} from './time-sim-controls';

interface FlagRow {
  key: string;
  enabled: boolean;
  description: string | null;
  payloadJson: Record<string, unknown> | null;
  updated_at: string | null;
}

const GROUP_ORDER: FeatureFlagGroup[] = ['incident', 'delivery', 'reliability'];

function bannerPayload(raw: Record<string, unknown> | null | undefined): {
  message: string;
  severity: MaintenanceBannerSeverity;
} {
  if (!raw) return { message: '', severity: 'info' };
  const message = typeof raw['message'] === 'string' ? (raw['message'] as string) : '';
  const severity = raw['severity'];
  const safeSeverity: MaintenanceBannerSeverity =
    severity === 'warning' || severity === 'critical' ? severity : 'info';
  return { message, severity: safeSeverity };
}

export default function AdminFeatureFlagsPage() {
  const { t, locale } = useI18n();
  const apiUrl = getPublicApiUrl();

  // Null until read: a switch drawn at its default is one tap from being saved over the real one.
  const [rows, setRows] = useState<FlagRow[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const refresh = useCallback(() => setRefreshKey((k) => k + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<FlagRow[]>(apiUrl, '/api/v1/admin/feature-flags', {
      signal: controller.signal,
    })
      .then((r) => {
        if (r.ok) {
          setRows(r.data);
          setError(null);
          return;
        }
        // No message is the unmount, or the refresh that replaced this read.
        const message = failureMessage(r, t, t('admin.featureFlags.loadError'));
        if (message) setError(message);
      })
      .finally(() => setLoading(false));
    return () => controller.abort();
  }, [apiUrl, refreshKey, t]);

  async function saveFlag(
    key: string,
    body: { enabled: boolean; payloadJson?: Record<string, unknown> | null },
  ) {
    setBusyKey(key);
    setError(null);
    try {
      const r = await apiRequest(apiUrl, `/api/v1/admin/feature-flags/${encodeURIComponent(key)}`, {
        method: 'PUT',
        body,
      });
      if (!r.ok) {
        const message = failureMessage(r, t, t('admin.featureFlags.toggleFailed'));
        if (message) setError(message);
        return;
      }
      refresh();
      // The time-simulation readout and the app's maintenance banner read the
      // public snapshot; without this they would show the old value until its
      // next 60 s poll. Awaited, so the row stays busy until it lands: Pause and
      // the nudges compute from that readout, and a second click before it
      // landed would start from the pre-save clock (two +5 giving +5, or a nudge
      // right after Pause un-pausing it).
      await refreshRuntimeFlags(apiUrl);
    } finally {
      setBusyKey(null);
    }
  }

  const grouped = useMemo(() => {
    const out: Record<FeatureFlagGroup | 'ungrouped', FeatureFlagDefinition[]> = {
      incident: [],
      delivery: [],
      reliability: [],
      ungrouped: [],
    };
    for (const def of FEATURE_FLAG_REGISTRY) {
      const bucket = def.group ?? 'ungrouped';
      out[bucket].push(def);
    }
    return out;
  }, []);

  return (
    <main className="mx-auto max-w-[110rem] px-6 py-12 lg:px-8">
      <AdminPageHeader
        eyebrow={t('admin.featureFlags.eyebrow')}
        title={t('admin.featureFlags.title')}
        subtitle={t('admin.featureFlags.description')}
      />

      {error && rows && (
        <div className="mb-4 rounded-md border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
          {error}
        </div>
      )}

      {loading ? (
        <p className="text-sm text-muted">{t('admin.featureFlags.loading')}</p>
      ) : !rows ? (
        <ReadFailed message={error ?? t('admin.featureFlags.loadError')} onRetry={refresh} />
      ) : (
        <div className="space-y-6">
          {GROUP_ORDER.map((group) => {
            const defs = grouped[group];
            if (!defs.length) return null;
            return (
              <section key={group}>
                <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">
                  {t(`admin.featureFlags.groups.${group}`)}
                </h2>
                <div className="overflow-hidden rounded-lg border border-border bg-surface shadow-sm">
                  <ul className="divide-y divide-border">
                    {defs.map((def) => (
                      <FlagItem
                        key={def.key}
                        def={def}
                        row={rows.find((r) => r.key === def.key) ?? null}
                        busy={busyKey === def.key}
                        onSave={saveFlag}
                        t={t}
                        locale={locale}
                      />
                    ))}
                  </ul>
                </div>
              </section>
            );
          })}
          {grouped.ungrouped.length > 0 && (
            <div className="overflow-hidden rounded-lg border border-border bg-surface shadow-sm">
              <ul className="divide-y divide-border">
                {grouped.ungrouped.map((def) => (
                  <FlagItem
                    key={def.key}
                    def={def}
                    row={rows.find((r) => r.key === def.key) ?? null}
                    busy={busyKey === def.key}
                    onSave={saveFlag}
                    t={t}
                    locale={locale}
                  />
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </main>
  );
}

interface FlagItemProps {
  def: FeatureFlagDefinition;
  row: FlagRow | null;
  busy: boolean;
  onSave: (
    key: string,
    body: { enabled: boolean; payloadJson?: Record<string, unknown> | null },
  ) => void | Promise<void>;
  t: (key: string, vars?: Record<string, string>) => string;
  locale: AppLocale;
}

function FlagItem({ def, row, busy, onSave, t, locale }: FlagItemProps) {
  const enabled = row?.enabled ?? def.default;
  const hasBannerPayload = def.payload === 'maintenance_banner';
  const hasTimeSimPayload = def.payload === 'time_simulation';
  const initialPayload = bannerPayload(row?.payloadJson ?? null);
  const [message, setMessage] = useState(initialPayload.message);
  const [severity, setSeverity] = useState<MaintenanceBannerSeverity>(initialPayload.severity);
  const [simLocal, setSimLocal] = useState(() =>
    isoToLocalInput(readSimulatedNowIso(row?.payloadJson ?? null)),
  );
  const storedTimeSimMode = readTimeSimMode(row?.payloadJson);

  // Resync local payload state when the row refreshes from the server
  // (e.g. another admin edited it). Without this, the local edits
  // could mask a server-side change after we refetch.
  useEffect(() => {
    const next = bannerPayload(row?.payloadJson ?? null);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- intentional resync of local edit state when the server row refreshes
    setMessage(next.message);
    setSeverity(next.severity);
    setSimLocal(isoToLocalInput(readSimulatedNowIso(row?.payloadJson ?? null)));
  }, [row?.payloadJson]);

  const dirty =
    hasBannerPayload &&
    (message !== initialPayload.message || severity !== initialPayload.severity);

  return (
    <li className="flex flex-col gap-3 p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <p className="text-base font-semibold text-foreground">{t(def.labelKey)}</p>
          <p className="mt-1 whitespace-pre-wrap text-sm text-foreground-secondary">
            {t(def.descriptionKey)}
          </p>
          {row?.updated_at && (
            <p className="mt-1 text-xs text-muted">
              {t('admin.featureFlags.lastUpdated', {
                date: new Date(row.updated_at).toLocaleString(localeToBcp47(locale)),
              })}
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={() =>
            void onSave(def.key, {
              enabled: !enabled,
              payloadJson: hasBannerPayload
                ? { message, severity }
                : hasTimeSimPayload
                  ? buildTimeSimPayload(simLocal, storedTimeSimMode)
                  : undefined,
            })
          }
          disabled={busy}
          className={`inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${
            enabled ? 'bg-success' : 'bg-border'
          }`}
          aria-pressed={enabled}
          aria-label={enabled ? t('admin.featureFlags.disable') : t('admin.featureFlags.enable')}
        >
          <span
            className={`inline-block h-5 w-5 transform rounded-full bg-surface shadow transition-transform ${
              enabled ? 'translate-x-6' : 'translate-x-1'
            }`}
          />
        </button>
      </div>

      {hasBannerPayload && (
        <div className="grid gap-3 rounded-md border border-border bg-background p-3 sm:grid-cols-[1fr_180px_auto] sm:items-end">
          <label className="flex flex-col gap-1 text-xs font-medium text-foreground-secondary">
            {t('admin.featureFlags.maintenanceBanner.messageLabel')}
            <textarea
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              rows={2}
              placeholder={t('admin.featureFlags.maintenanceBanner.messagePlaceholder')}
              className="rounded border border-border bg-surface px-2 py-1 text-sm text-foreground"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium text-foreground-secondary">
            {t('admin.featureFlags.maintenanceBanner.severityLabel')}
            <select
              value={severity}
              onChange={(e) => setSeverity(e.target.value as MaintenanceBannerSeverity)}
              className="rounded border border-border bg-surface px-2 py-1 text-sm text-foreground"
            >
              <option value="info">{t('admin.featureFlags.maintenanceBanner.severityInfo')}</option>
              <option value="warning">
                {t('admin.featureFlags.maintenanceBanner.severityWarning')}
              </option>
              <option value="critical">
                {t('admin.featureFlags.maintenanceBanner.severityCritical')}
              </option>
            </select>
          </label>
          <button
            type="button"
            disabled={busy || !dirty}
            onClick={() => void onSave(def.key, { enabled, payloadJson: { message, severity } })}
            className="h-9 rounded-md bg-strong px-3 text-sm font-medium text-strong-foreground transition-opacity hover:opacity-90 disabled:opacity-40"
          >
            {t('admin.featureFlags.maintenanceBanner.saveButton')}
          </button>
        </div>
      )}

      {hasTimeSimPayload && (
        <TimeSimulationControls
          busy={busy}
          simLocal={simLocal}
          onSimLocalChange={setSimLocal}
          storedMode={storedTimeSimMode}
          onSave={(payloadJson) => void onSave(def.key, { enabled: true, payloadJson })}
          t={t}
          locale={locale}
        />
      )}
    </li>
  );
}
