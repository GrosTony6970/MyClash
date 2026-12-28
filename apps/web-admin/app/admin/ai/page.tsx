'use client';

import { useEffect, useState } from 'react';
import { AdminPageHeader, MetricCard, StatsGrid } from '@myclash/ui';
import { useI18n } from '@myclash/next-i18n/client';
import { apiRequest, failureMessage } from '@myclash/api-client';
import { AiUsageView, type UsageRollup } from '@/components/ai/AiUsageView';
import { getPublicApiUrl } from '@/lib/api-url';
import { ReadFailed } from '@/components/ReadFailed';

interface PlatformAIConfig {
  monthlyBudgetEur: number | null;
  /** The number the platform budget check reads: the organisations' keys + the platform key. */
  spentMtdEur: number;
  updatedAt: string | null;
}

/**
 * Start of the current month, UTC — matches the backend's `currentMonthStartIso`
 * so "this month" spend is metered against the monthly budget ceiling. Without
 * this the usage rollup returns ALL-TIME totals, which would over-report
 * utilization against a monthly cap.
 */
function monthStartIso(): string {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
}

function eur(n: number | null): string {
  return n === null ? '—' : `€${n.toFixed(2)}`;
}

export default function AdminAIDashboardPage() {
  const apiUrl = getPublicApiUrl();
  const { t } = useI18n();
  const [config, setConfig] = useState<PlatformAIConfig | null>(null);
  const [rollup, setRollup] = useState<UsageRollup | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const from = monthStartIso();
    void Promise.all([
      apiRequest<PlatformAIConfig>(apiUrl, '/api/v1/admin/ai-settings', {
        signal: controller.signal,
      }),
      apiRequest<UsageRollup>(
        apiUrl,
        `/api/v1/admin/ai-usage/summary?from=${encodeURIComponent(from)}`,
        { signal: controller.signal },
      ),
    ]).then(([cfg, usage]) => {
      if (cfg.ok) setConfig(cfg.data);
      if (usage.ok) setRollup(usage.data);
      // Both reads used to swallow a REFUSAL into `null` and only the dropped
      // connection reached the catch — so a 403 on this console left it showing
      // zeroes with nothing to explain them.
      const failed = [cfg, usage].find((r) => !r.ok);
      if (!failed) setError(null);
      if (failed && !failed.ok) {
        const message = failureMessage(failed, t, t('admin.aiSettings.loadError'));
        if (message) setError(message);
      }
    });
    return () => controller.abort();
  }, [apiUrl, t, attempt]);

  // Against the ceiling: the platform budget's own number (ruling 1167), never the rollup, which
  // is the organisations' usage report and leaves the platform key out.
  // Null: not read. A dash, never €0 nor "unlimited".
  const spent = config?.spentMtdEur ?? null;
  const ceiling = config?.monthlyBudgetEur ?? null;
  const utilization =
    spent !== null && ceiling && ceiling > 0 ? Math.round((spent / ceiling) * 100) : null;

  return (
    <main className="mx-auto max-w-5xl px-6 py-12 lg:px-8">
      <AdminPageHeader
        eyebrow={t('admin.aiSettings.eyebrow')}
        title={t('admin.aiSettings.dashboardTitle')}
        subtitle={t('admin.aiSettings.dashboardDescription')}
      />

      {error && (
        <div className="mb-6">
          <ReadFailed message={error} onRetry={() => setAttempt((n) => n + 1)} />
        </div>
      )}

      <StatsGrid cols={4} className="mb-10">
        <MetricCard label={t('admin.aiSettings.spendMtd')} value={eur(spent)} />
        <MetricCard
          label={t('admin.aiSettings.organisationsSpendMtd')}
          value={eur(rollup?.total.costEur ?? null)}
        />
        <MetricCard
          label={t('admin.aiSettings.budgetCeiling')}
          value={config && ceiling == null ? t('admin.aiSettings.keys.unlimited') : eur(ceiling)}
        />
        <MetricCard
          label={t('admin.aiSettings.utilization')}
          value={utilization == null ? '—' : `${utilization}%`}
        />
      </StatsGrid>

      <section className="rounded-xl border border-border bg-surface p-6">
        <h2 className="mb-4 font-display text-lg font-semibold text-foreground">
          {t('admin.aiSettings.usageTitle')}
        </h2>
        {rollup ? (
          <AiUsageView rollup={rollup} t={t} />
        ) : (
          !error && <p className="text-sm text-muted">{t('common.loading')}</p>
        )}
      </section>
    </main>
  );
}
