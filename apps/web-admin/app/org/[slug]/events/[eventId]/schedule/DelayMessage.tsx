'use client';

import Link from 'next/link';
import { useI18n } from '@myclash/next-i18n/client';

/** A delay the board saved: one piste, or the rest of the day (`piste` null). Below zero: earlier. */
export interface DelayDone {
  minutes: number;
  piste: string | null;
}

/**
 * After a delay, a message ready to send to the Fighters and the referees (UX U12), as the Pools and
 * the bracket offer one. It opens the message page filled in: nothing goes out before "Send".
 */
export function DelayMessage({
  done,
  slug,
  eventId,
  onDismiss,
}: {
  done: DelayDone;
  slug: string;
  eventId: string;
  onDismiss: () => void;
}) {
  const { t } = useI18n();
  const min = Math.abs(done.minutes);
  const where = done.piste ?? t('organizer.schedulePage.delayMessage.wholeDay');
  const title =
    done.minutes > 0
      ? t('organizer.schedulePage.delayMessage.later', { where, min })
      : t('organizer.schedulePage.delayMessage.earlier', { where, min });
  const query = new URLSearchParams({
    ...{ targetType: 'fighters_and_referees', severity: 'warning', title },
    body: t('organizer.schedulePage.delayMessage.body'),
  });
  return (
    <div
      role="status"
      className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-border bg-surface px-4 py-3 text-sm"
    >
      <span className="text-foreground">{title}</span>
      <Link
        href={`/org/${slug}/events/${eventId}/notifications?${query.toString()}`}
        className="font-semibold text-accent hover:underline"
      >
        {t('organizer.schedulePage.delayMessage.write')}
      </Link>
      <button
        type="button"
        aria-label={t('actions.close')}
        onClick={onDismiss}
        className="ml-auto font-bold text-muted hover:text-foreground"
      >
        ✕
      </button>
    </div>
  );
}
