'use client';
import Link from 'next/link';
import { useI18n } from '@myclash/next-i18n/client';
import type { BoardRow } from '@/lib/live-board/types';

/**
 * The winners the table decided by hand on this piste (ruling 2056), each until somebody says it was
 * seen. Under the row, not in the place of the call: a medic call and a decision show together.
 */
export function DecisionAlerts({
  row,
  onAck,
  readOnly,
  slug,
  eventId,
}: {
  row: BoardRow;
  onAck: (recordId: string) => void;
  readOnly: boolean;
  slug: string;
  eventId: string;
}) {
  const { t } = useI18n();
  return row.decisions.map((decision) => (
    <div
      key={decision.id}
      data-testid="winner-decision"
      className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md bg-danger/10 px-2 py-1 text-xs text-danger"
    >
      <Link
        href={`/org/${slug}/events/${eventId}/matches/${decision.matchId}`}
        className="font-semibold hover:underline"
      >
        {t('organizer.live.decision.line', {
          bout: decision.label,
          winner: decision.winnerName ?? '?',
        })}
      </Link>
      {decision.reason && <span className="min-w-0 break-words">{decision.reason}</span>}
      <button
        type="button"
        onClick={() => onAck(decision.id)}
        disabled={readOnly}
        aria-label={`${t('organizer.live.decision.seen')} ${decision.label}`}
        className="ml-auto rounded-md border border-danger/40 px-2 py-1 font-semibold disabled:opacity-50"
      >
        {t('organizer.live.decision.seen')}
      </button>
    </div>
  ));
}
