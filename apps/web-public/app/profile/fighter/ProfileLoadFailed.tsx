'use client';

import { Button } from '@myclash/ui';
import { useI18n } from '@myclash/next-i18n/client';

/**
 * The refusals of the dashboard read that open the claim path: 404, no Fighter profile is linked to
 * this account, and 401, a login that could not be renewed (that path says to sign in). Any other
 * failure is a fault, and says nothing about the account.
 */
export const answersNoProfile = (status: number): boolean => status === 404 || status === 401;

/** The profile could not be loaded, for a reason that is not the Fighter's: they may try again. */
export function ProfileLoadFailed({ error, onRetry }: { error: string; onRetry: () => void }) {
  const { t } = useI18n();
  return (
    <div className="rounded-xl border border-danger/40 bg-danger/5 p-4">
      <p className="text-sm text-danger" role="alert">
        {error}
      </p>
      <Button variant="outline" size="sm" className="mt-3" onClick={onRetry}>
        {t('common.identityRetry')}
      </Button>
    </div>
  );
}
