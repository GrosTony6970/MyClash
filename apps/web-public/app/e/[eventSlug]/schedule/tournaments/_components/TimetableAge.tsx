'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { ScheduleUpdatedBadge } from '@/components/me/ScheduleUpdatedBadge';
import { drawAgain } from '@/lib/draw-again';

/** A page younger than this is not drawn again when its tab comes back. */
export const TIMETABLE_FRESH_MS = 60_000;

/**
 * "Updated 14:02", and the timetable drawn again when the visitor comes back to its tab (UX U41): the
 * programme moves during the day, and a phone keeps the tab open from the morning.
 */
export function TimetableAge({ readAt, tz }: { readAt: number; tz: string }) {
  const router = useRouter();
  useEffect(() => {
    let left = false;
    const cameBack = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - readAt >= TIMETABLE_FRESH_MS) void drawAgain(router, () => left);
    };
    document.addEventListener('visibilitychange', cameBack);
    return () => {
      left = true;
      document.removeEventListener('visibilitychange', cameBack);
    };
  }, [router, readAt]);
  return <ScheduleUpdatedBadge updatedAt={readAt} offline={false} tz={tz} />;
}
