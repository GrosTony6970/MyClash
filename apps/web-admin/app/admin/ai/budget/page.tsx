'use client';

import { useEffect, useState } from 'react';
import { AdminPageHeader } from '@myclash/ui';
import { useI18n } from '@myclash/next-i18n/client';
import { apiRequest, failureMessage } from '@myclash/api-client';
import { AiBudgetView } from '@/components/ai/AiBudgetView';
import { ReadFailed } from '@/components/ReadFailed';
import { getPublicApiUrl } from '@/lib/api-url';

interface PlatformAIConfig {
  monthlyBudgetEur: number | null;
  /**
   * The number the platform budget check reads: the organisations' keys + the platform key, this
   * month (ruling 1167). The save answers it too, so the panel refreshes with it.
   */
  spentMtdEur: number;
  updatedAt: string | null;
}

export default function AdminAIBudgetPage() {
  const apiUrl = getPublicApiUrl();
  const { t } = useI18n();
  const [config, setConfig] = useState<PlatformAIConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<PlatformAIConfig>(apiUrl, '/api/v1/admin/ai-settings', {
      signal: controller.signal,
    }).then((cfg) => {
      if (cfg.ok) {
        setConfig(cfg.data);
        setError(null);
        return;
      }
      // The read used to swallow a REFUSAL into `null` — so a 403 on this
      // console left it showing zeroes with nothing to explain them.
      const message = failureMessage(cfg, t, t('admin.aiSettings.loadError'));
      if (message) setError(message);
    });
    return () => controller.abort();
  }, [apiUrl, t, attempt]);

  async function saveBudget(value: number | null) {
    const r = await apiRequest<
      Omit<PlatformAIConfig, 'spentMtdEur'> & { spentMtdEur: number | null }
    >(apiUrl, '/api/v1/admin/ai-settings/budget', {
      method: 'PATCH',
      body: { monthlyBudgetEur: value },
    });
    if (!r.ok) {
      // Keeps throwing: `AiBudgetView` renders `e.message` in its own error
      // line, and swallowing here would leave the field claiming it saved. It
      // passes no signal, so the abort `failureMessage` answers null for cannot
      // arrive; the fallback is what a future signal would land on.
      const reason = t('admin.aiSettings.budgetError');
      throw new Error(failureMessage(r, t, reason) ?? reason);
    }
    // The spend is null when only its read after the save failed: the one on screen stays.
    const saved = r.data;
    setConfig((shown) => ({
      ...saved,
      spentMtdEur: saved.spentMtdEur ?? shown?.spentMtdEur ?? 0,
    }));
  }

  return (
    <main className="mx-auto max-w-2xl px-6 py-12 lg:px-8">
      <AdminPageHeader
        eyebrow={t('admin.aiSettings.eyebrow')}
        title={t('admin.aiSettings.budgetTitle')}
        subtitle={t('admin.aiSettings.budgetDescription')}
      />
      <section className="rounded-xl border border-border bg-surface p-6">
        {/* The box starts from the stored ceiling: drawn before the read it was empty, and a Save
            removed the ceiling. */}
        {config ? (
          <AiBudgetView
            budgetEur={config.monthlyBudgetEur}
            spentEur={config.spentMtdEur}
            onSave={saveBudget}
            t={t}
          />
        ) : error ? (
          <ReadFailed message={error} onRetry={() => setAttempt((n) => n + 1)} />
        ) : (
          <p className="text-sm text-muted">{t('common.loading')}</p>
        )}
      </section>
    </main>
  );
}
