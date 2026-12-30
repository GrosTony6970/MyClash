'use client';
import Link from 'next/link';
import { useI18n } from '@myclash/next-i18n/client';
import { DOT } from '@/lib/live-board/live-board-state';
import type { HealthState } from '@/lib/live-board/live-board-state';
import { timingReadout } from '@/lib/live-board/board-timing-labels';
import { healthCellText } from '@/lib/live-board/health-cell';
import { BoardBoutLine } from '@/lib/live-board/board-bout-line';
import { pisteInSchedule } from '../schedule/asked-piste';
import { DecisionAlerts } from './DecisionAlerts';
import { TabletsWarning } from './TabletsWarning';
import { statusLabel } from '@myclash/ui';
import type { BoardRow } from '@/lib/live-board/types';

type T = ReturnType<typeof useI18n>['t'];

// Mobile (< md): one stacked card per piste. The wide desktop row
// (BoardRowView) is unusable on a phone — this variant stacks the piste
// header, the score line, and a wrapping meta row (status · scorer · health)
// so a card never forces horizontal scroll.
export function BoardCard({
  row,
  state,
  nowMs,
  serverNowMs,
  slug,
  eventId,
  onAck,
  onAckDecision,
  readOnly,
  t,
}: {
  row: BoardRow;
  state: HealthState;
  nowMs: number;
  /** The server's real clock: a check-in's age (ruling 951). */
  serverNowMs: number;
  slug: string;
  eventId: string;
  onAck: (id: string) => void;
  onAckDecision: (recordId: string) => void;
  readOnly: boolean;
  t: T;
}) {
  const { locale } = useI18n();
  const cm = row.currentMatch;
  const timing = timingReadout(row, nowMs, locale, t);
  return (
    <li
      className="flex flex-col gap-1.5 py-3"
      data-testid="live-row"
      data-lice-name={row.lice.name}
    >
      <div className="flex items-center gap-2">
        <span
          role="img"
          className={`h-3 w-3 shrink-0 rounded-full ${DOT[state]}`}
          aria-label={t(`organizer.live.state.${state}`)}
        />
        <Link
          href={pisteInSchedule(slug, eventId, row.lice.id)}
          className="min-w-0 flex-1 truncate font-semibold text-foreground hover:underline"
          title={row.lice.name}
        >
          {row.lice.name}
        </Link>
        <TabletsWarning row={row} compact={false} t={t} />
        {row.nextUp && (
          <Link
            href={`/org/${slug}/events/${eventId}/matches/${row.nextUp.matchId}`}
            className="shrink-0 text-xs text-muted hover:underline"
            title={t('organizer.live.nextLabel')}
          >
            {t('organizer.live.nextLabel')} · {row.nextUp.label}
          </Link>
        )}
      </div>
      {cm ? (
        <Link
          href={`/org/${slug}/events/${eventId}/matches/${cm.id}`}
          className="truncate text-foreground hover:underline"
        >
          <BoardBoutLine match={cm} t={t} />
        </Link>
      ) : (
        <span className="text-muted">{t('organizer.live.noBout')}</span>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
        <span className="text-foreground-secondary">{t(`organizer.live.state.${state}`)}</span>
        {cm && (
          <span>{`${cm.round ? `R${cm.round} · ` : ''}${statusLabel('match', cm.status, t)}`}</span>
        )}
        {timing.clock && <span className="tabular-nums text-foreground">{timing.clock}</span>}
        {timing.behind && (
          <span className={timing.warn ? 'text-warning' : undefined}>{timing.behind}</span>
        )}
        <span className="min-w-0 truncate">
          {row.scorer ? (
            <Link href={`/org/${slug}/events/${eventId}/staff`} className="hover:underline">
              {row.scorer.name}
            </Link>
          ) : (
            t('organizer.live.state.no_scorer')
          )}
        </span>
        <span>{healthCellText(row, state, serverNowMs, locale, t)}</span>
      </div>
      {row.attention && row.scorer && (
        <button
          type="button"
          onClick={() => onAck(row.scorer!.accountId)}
          disabled={readOnly}
          className="self-start rounded-md bg-danger/10 px-2 py-1 text-xs text-danger disabled:opacity-50"
        >
          {t(`organizer.live.reason.${row.attention.reason}`)} · {t('organizer.live.ack')}
        </button>
      )}
      <DecisionAlerts
        row={row}
        onAck={onAckDecision}
        readOnly={readOnly}
        slug={slug}
        eventId={eventId}
      />
    </li>
  );
}
