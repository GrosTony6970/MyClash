'use client';

import Link from 'next/link';
import { useI18n } from '@myclash/next-i18n/client';
import { hubTabPath } from '../hub-tabs';
import type { MyEvent } from '../types';

/** The way to the recap from the Overview, while the recap is ready (rulings 1907, 1908). */
export function RecapBanner({ myEvent }: { myEvent: MyEvent }) {
  const { t } = useI18n();
  if (!myEvent.recapReady) return null;
  const { slug, startDate, endDate } = myEvent.event;
  const oneDay = endDate === null || startDate === endDate;
  return (
    <Link
      href={hubTabPath(slug, 'recap')}
      className="mb-6 flex min-h-14 items-center justify-between gap-3 rounded-xl bg-strong px-4 py-3 font-display text-lg font-bold text-strong-foreground hover:bg-strong-hover"
    >
      {t(oneDay ? 'publicApp.me.hub.recapDay' : 'publicApp.me.hub.recapWeekend')}
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        className="h-5 w-5 shrink-0"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
      >
        <path d="M9 6l6 6-6 6" />
      </svg>
    </Link>
  );
}
