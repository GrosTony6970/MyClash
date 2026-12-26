'use client';

import { useI18n } from '@myclash/next-i18n/client';

/**
 * The Schedule tab for an account that is on no participants list of the Event: an invited instructor, most
 * often. It said "could not load", with a Retry that failed for ever.
 */
export function NoScheduleHere() {
  const { t } = useI18n();
  return (
    <div role="alert" className="rounded-xl border border-border bg-surface p-4 text-sm">
      <p className="font-semibold text-foreground">{t('publicApp.mySchedule.notOnListTitle')}</p>
      <p className="mt-1 text-foreground-secondary">
        {t('publicApp.workshopDetail.accountNotOnRoster')}
      </p>
    </div>
  );
}
