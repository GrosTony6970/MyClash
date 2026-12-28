'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useI18n } from '@myclash/next-i18n/client';
import { staffRoutePrefix } from '@/lib/nav';

export default function OfflinePage() {
  const { t } = useI18n();
  const pathname = usePathname();

  return (
    <main className="flex min-h-screen flex-col items-center justify-center p-8 text-center">
      <div className="text-5xl mb-4">📡</div>
      <h1 className="text-2xl font-bold mb-2">{t('offline.title')}</h1>
      <p className="text-muted text-sm max-w-xs">{t('offline.description')}</p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <button
          onClick={() => window.location.reload()}
          className="min-h-[44px] bg-surface hover:bg-border text-foreground px-6 rounded-lg text-sm transition-colors"
        >
          {t('offline.tryAgain')}
        </button>
        {/* The pistes open from what the tablet keeps. */}
        <Link
          href={`${staffRoutePrefix(pathname)}/lices`}
          className="inline-flex min-h-[44px] items-center rounded-lg border border-border px-6 text-sm font-semibold"
        >
          {t('scoring.lice.yourLices')}
        </Link>
      </div>
    </main>
  );
}
