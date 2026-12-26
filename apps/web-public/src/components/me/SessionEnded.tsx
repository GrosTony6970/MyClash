'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useI18n } from '@myclash/next-i18n/client';
import { loginHref } from '@/lib/sign-in-return';

/** A login that ended while a page of the personal space was open: said, with the way back to this page. */
export function SessionEnded() {
  const { t } = useI18n();
  const pathname = usePathname();
  return (
    <div role="alert" className="rounded-xl border border-border bg-surface p-4 text-sm">
      <p className="font-semibold text-foreground">{t('publicApp.me.events.sessionEnded')}</p>
      <Link href={loginHref(pathname)} className="mt-3 inline-block font-semibold text-accent">
        {t('publicApp.home.signIn')}
      </Link>
    </div>
  );
}
