import { apiRequest } from '@myclash/api-client';
import type { Translator } from '@myclash/next-i18n/client';
import type { ConfirmOptions } from '@myclash/ui';
import { getPublicApiUrl } from '@/lib/api-url';

interface OpenWork {
  openBouts?: number;
  checks: Array<{ key: string; values?: Record<string, string | number> }>;
}

/**
 * The question before an Event is closed (UX U10): what is still open, and that corrections stop.
 * "Completed" was one value of a list in the Event's edit window, and saving it asked nothing.
 *
 * The counts are read when it is asked, for on the day the page may be hours old. A read that failed
 * says so: "nothing is open" would be the one wrong answer.
 */
export async function closeEventQuestion(
  eventId: string,
  name: string,
  t: Translator,
): Promise<ConfirmOptions> {
  const read = await apiRequest<OpenWork>(getPublicApiUrl(), `/api/v1/events/${eventId}/readiness`);
  return {
    title: t('organizer.closeEvent.title', { name }),
    description: [
      read.ok ? openWork(read.data, t) : t('organizer.closeEvent.uncounted'),
      t('organizer.closeEvent.body'),
    ].join(' '),
    confirmLabel: t('organizer.closeEvent.yes'),
    cancelLabel: t('common.cancel'),
    danger: true,
  };
}

function openWork(work: OpenWork, t: Translator): string {
  const bouts = work.openBouts ?? 0;
  const reviews = Number(
    work.checks.find((c) => c.key === 'penaltyReviews')?.values?.['count'] ?? 0,
  );
  const lines = [
    bouts > 0 && t('organizer.closeEvent.openBouts', { count: bouts }),
    reviews > 0 && t('organizer.closeEvent.openReviews', { count: reviews }),
  ].filter(Boolean);
  return lines.length > 0 ? lines.join(' ') : t('organizer.closeEvent.nothingOpen');
}
