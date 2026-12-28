'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { Field } from './SettingsFields';

export interface AIUsage {
  totalSpendEur: number;
  cap: number | null;
  remainingEur: number | null;
  callCount: number;
}

function UsageLine({ usage }: { usage: AIUsage }) {
  const { t } = useI18n();
  const spent = usage.totalSpendEur.toFixed(2);
  if (usage.cap === null) {
    return (
      <p className="text-sm text-muted">
        {t('organizer.eventHub.budgetNoCap', { spent, calls: usage.callCount })}
      </p>
    );
  }
  const share = Math.min(100, (usage.totalSpendEur / usage.cap) * 100);
  return (
    <div>
      <p className="mb-1 text-sm text-foreground-secondary">
        {t('organizer.eventHub.budgetUsed', { spent, cap: usage.cap.toFixed(2) })}
      </p>
      <div className="h-2 overflow-hidden rounded-full bg-border">
        <div
          className="h-full rounded-full bg-accent transition-all"
          style={{ width: `${share}%` }}
        />
      </div>
    </div>
  );
}

/** The most the AI may spend on this Event, and what it has spent. For a club that has an AI key. */
export function AiSpendField({
  value,
  usage,
  onChange,
}: {
  value: string;
  usage: AIUsage | null;
  onChange: (cap: string) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="grid gap-3 sm:col-span-2 sm:grid-cols-2 sm:items-end">
      <Field label={t('organizer.eventHub.spendCap')}>
        <input
          type="number"
          min="0"
          step="0.01"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-label={t('organizer.eventHub.spendCap')}
          placeholder={t('organizer.eventHub.noCap')}
          className="rounded-md border border-border bg-surface px-3 py-2 text-sm disabled:opacity-50"
        />
      </Field>
      {usage && <UsageLine usage={usage} />}
    </div>
  );
}
