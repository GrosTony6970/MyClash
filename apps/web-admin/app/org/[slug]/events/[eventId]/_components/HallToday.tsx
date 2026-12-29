'use client';

import Link from 'next/link';
import { Button, useSecondsClock } from '@myclash/ui';
import { useI18n } from '@myclash/next-i18n/client';
import { getPublicApiUrl } from '@/lib/api-url';
import { useBoardStates } from '@/lib/live-board/use-board-states';
import { useLiveBoard } from '@/lib/live-board/useLiveBoard';
import { StaleNumbers, SummaryStats } from '../live/BoardSummary';

function WaysIn({ base }: { base: string }) {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap gap-2">
      <Button asChild variant="outline">
        <Link href={`${base}/day`}>{t('organizer.startOfDay.navLabel')}</Link>
      </Button>
      <Button asChild variant="primary" size="lg">
        <Link href={`${base}/live`}>{t('organizer.eventHub.hall.open')}</Link>
      </Button>
    </div>
  );
}

function Unread() {
  const { t } = useI18n();
  return (
    <p role="alert" className="text-sm text-danger">
      {t('organizer.live.unread')}
    </p>
  );
}

/**
 * The hall on the day, first on the overview of a running Event (UX U14): the numbers of the Live board,
 * the cards to decide, and the way in. The board's own read and its own words, so the two never disagree.
 */
export function HallToday({
  slug,
  eventId,
  reviews,
}: {
  slug: string;
  eventId: string;
  /** The disqualifications nobody decided yet. */
  reviews: number;
}) {
  const { t } = useI18n();
  const { rows, progress, freshness, error } = useLiveBoard(eventId);
  const { nowMs, serverNowMs } = useSecondsClock(getPublicApiUrl());
  const stateOf = useBoardStates(rows, nowMs, serverNowMs);
  const base = `/org/${slug}/events/${eventId}`;
  return (
    <section
      aria-label={t('organizer.eventHub.hall.title')}
      className="mb-8 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-surface p-5"
    >
      <div className="min-w-0 space-y-2">
        <h2 className="font-display text-lg font-semibold text-foreground sm:text-xl">
          {t('organizer.eventHub.hall.title')}
        </h2>
        <StaleNumbers freshness={freshness} />
        {!rows && error && <Unread />}
        {rows && (
          <SummaryStats
            rows={rows}
            stateOf={stateOf}
            attention={rows.filter((row) => row.attention).length}
            progress={progress}
            nowMs={nowMs}
            t={t}
          />
        )}
        {reviews > 0 && (
          <Link
            href={`${base}/penalties`}
            className="block text-sm font-semibold text-danger hover:underline"
          >
            {t('organizer.eventHub.hall.reviews', { count: reviews })}
          </Link>
        )}
      </div>
      <WaysIn base={base} />
    </section>
  );
}
