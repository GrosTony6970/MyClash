'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { ReadFailed } from '@/components/ReadFailed';
import type { RulesStatus } from './useEffectiveRules';

/**
 * What a rules screen shows instead of its form: while the rules are read, and when they cannot be
 * (ruling 46: no form before the read, and a failed read shows the error and a Retry, no Save).
 * The ONE owner for the settings tabs and the wizard steps. Nothing once the form is ready.
 * `failed`: what could not be read, when it is not the rules.
 */
export function RulesFormState({
  status,
  onRetry,
  failed,
}: {
  status: RulesStatus;
  onRetry: () => void;
  failed?: string;
}) {
  const { t } = useI18n();
  if (status === 'ready') return null;
  if (status === 'loading') {
    return (
      <p role="status" className="text-sm text-muted">
        {t('common.loading')}
      </p>
    );
  }
  return (
    <ReadFailed message={failed ?? t('admin.orgTournaments.rulesReadFailed')} onRetry={onRetry} />
  );
}
