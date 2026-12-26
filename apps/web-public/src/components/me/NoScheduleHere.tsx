'use client';

import Link from 'next/link';
import { useI18n } from '@myclash/next-i18n/client';
import { loginHref } from '@/lib/sign-in-return';
import type { UnknownCaller } from './workshop-booking';

/**
 * The Schedule tab of an Event the server knows this person at nowhere in its participants list: an
 * invited instructor, most often, who is on no roster. It said "could not load", with a Retry that failed
 * for ever. A login that ended while the page was open gets the way back in.
 */
export function NoScheduleHere({ who, returnTo }: { who: UnknownCaller; returnTo: string }) {
  const { t } = useI18n();
  const account = who === 'account';
  return (
    <div role="status" className="rounded-xl border border-border bg-surface p-4 text-sm">
      <p className="font-semibold text-foreground">
        {t(account ? 'publicApp.mySchedule.notOnListTitle' : 'publicApp.mySchedule.signInTitle')}
      </p>
      {account ? (
        <p className="mt-1 text-foreground-secondary">
          {t('publicApp.workshopDetail.accountNotOnRoster')}
        </p>
      ) : (
        <Link href={loginHref(returnTo)} className="mt-3 inline-block font-semibold text-accent">
          {t('publicApp.home.signIn')}
        </Link>
      )}
    </div>
  );
}
