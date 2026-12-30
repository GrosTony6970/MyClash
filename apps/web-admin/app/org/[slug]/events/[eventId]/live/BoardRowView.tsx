'use client';
import Link from 'next/link';
import { useId } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { DOT } from '@/lib/live-board/live-board-state';
import type { HealthState } from '@/lib/live-board/live-board-state';
import { timingReadout } from '@/lib/live-board/board-timing-labels';
import { healthCellText } from '@/lib/live-board/health-cell';
import { BoardBoutLine } from '@/lib/live-board/board-bout-line';
import { BoardRowDetail } from './BoardRowDetail';
import { pisteInSchedule } from '../schedule/asked-piste';
import { DecisionAlerts } from './DecisionAlerts';
import { TabletsWarning } from './TabletsWarning';
import { statusLabel } from '@myclash/ui';
import type { BoardRow, LiveBoardAccount } from '@/lib/live-board/types';

type T = ReturnType<typeof useI18n>['t'];

/**
 * The column widths, shared by the headings and every row, so the cells line up as a table would
 * without the markup cost of one. They hold about 850 px: below 2xl the bout has a line of its own
 * under them (UX U6), for beside them the two names were cut to nothing on a laptop.
 */
const COL = {
  state: 'w-40 shrink-0',
  piste: 'w-32 shrink-0',
  bout: 'order-last min-w-0 basis-full pl-5 2xl:order-none 2xl:flex-1 2xl:basis-0 2xl:pl-0',
  status: 'w-24 shrink-0',
  time: 'w-40 shrink-0',
  scorer: 'min-w-0 flex-1 basis-0 2xl:w-28 2xl:flex-none',
  tablet: 'w-28 shrink-0',
  next: 'w-20 shrink-0 text-right',
};
const LINE = 'flex flex-wrap items-center gap-x-3 gap-y-1 2xl:flex-nowrap';

/** What each column holds. "Bout" is named only where it is a column. */
export function BoardColumnHeadings({ t }: { t: T }) {
  return (
    <div
      className={`${LINE} border-b border-border pb-1 text-xs font-semibold uppercase tracking-wide text-muted`}
    >
      <span className={COL.state}>{t('organizer.live.columns.state')}</span>
      <span className={COL.piste}>{t('organizer.live.columns.piste')}</span>
      <span className="hidden min-w-0 flex-1 2xl:inline">{t('organizer.live.columns.bout')}</span>
      <span className={COL.status}>{t('organizer.live.columns.status')}</span>
      <span className={COL.time}>{t('organizer.live.columns.time')}</span>
      <span className={COL.scorer}>{t('organizer.live.columns.scorer')}</span>
      <span className={COL.tablet}>{t('organizer.live.columns.tablet')}</span>
      <span className={COL.next}>{t('organizer.live.nextLabel')}</span>
    </div>
  );
}

/** The dot with its word, or the call for help with the button that answers it. */
function RowState({
  row,
  state,
  onAck,
  readOnly,
  t,
}: {
  row: BoardRow;
  state: HealthState;
  onAck: (id: string) => void;
  readOnly: boolean;
  t: T;
}) {
  const { attention, scorer } = row;
  return (
    <span className={`flex items-center gap-2 ${COL.state}`}>
      <span aria-hidden className={`h-3 w-3 shrink-0 rounded-full ${DOT[state]}`} />
      {attention && scorer ? (
        <button
          type="button"
          onClick={() => onAck(scorer.accountId)}
          disabled={readOnly}
          className="relative z-10 rounded-md bg-danger/10 px-2 py-1 text-danger disabled:opacity-50"
        >
          {t(`organizer.live.reason.${attention.reason}`)} · {t('organizer.live.ack')}
        </button>
      ) : (
        <span className="min-w-0 text-foreground-secondary">
          {t(`organizer.live.state.${state}`)}
        </span>
      )}
    </span>
  );
}

// Desktop (>= md): one wide row per piste, rendered as an <li> inside the board's <ul>.
export function BoardRowView({
  row,
  state,
  nowMs,
  serverNowMs,
  expanded,
  onToggle,
  eventSlug,
  accounts,
  onAssignScorer,
  onBoutChanged,
  readOnly,
  slug,
  eventId,
  onAck,
  onAckDecision,
  t,
}: {
  row: BoardRow;
  /** Derived once per tick by the board, so every surface agrees on the instant. */
  state: HealthState;
  nowMs: number;
  /** The server's real clock: a check-in's age (ruling 951). */
  serverNowMs: number;
  expanded: boolean;
  onToggle: () => void;
  eventSlug: string | null;
  accounts: LiveBoardAccount[];
  onAssignScorer: (liceId: string, staffAccountId: string | null) => Promise<string[]>;
  onBoutChanged: () => void;
  /** The Event is archived: the server refuses the board's two saves. */
  readOnly: boolean;
  slug: string;
  eventId: string;
  onAck: (id: string) => void;
  onAckDecision: (recordId: string) => void;
  t: T;
}) {
  const { locale } = useI18n();
  const cm = row.currentMatch;
  const timing = timingReadout(row, nowMs, locale, t);
  const detailId = useId();
  return (
    <li className="py-2 text-sm" data-testid="live-row" data-lice-name={row.lice.name}>
      {/*
        The expand affordance is an absolutely-positioned overlay button rather
        than a wrapper, because the row still carries real links (the piste, the
        bout, the scorer) and a <button> may not contain an <a>. The links sit
        above it on z-10; everywhere else in the row toggles.
      */}
      <div className={`relative ${LINE}`}>
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={expanded}
          aria-controls={detailId}
          aria-label={t('organizer.live.detail.toggle', { lice: row.lice.name })}
          className="absolute inset-0 z-0 cursor-pointer rounded-sm hover:bg-foreground/5"
        />
        <RowState row={row} state={state} onAck={onAck} readOnly={readOnly} t={t} />
        <span className={`flex items-center gap-1 ${COL.piste}`}>
          <Link
            href={pisteInSchedule(slug, eventId, row.lice.id)}
            className="relative z-10 min-w-0 truncate font-semibold text-foreground hover:underline"
            title={row.lice.name}
          >
            {row.lice.name}
          </Link>
          <TabletsWarning row={row} compact t={t} />
        </span>
        {cm ? (
          <Link
            href={`/org/${slug}/events/${eventId}/matches/${cm.id}`}
            className={`relative z-10 truncate text-foreground hover:underline ${COL.bout}`}
          >
            <BoardBoutLine match={cm} t={t} />
          </Link>
        ) : (
          <span className={`truncate text-muted ${COL.bout}`}>{t('organizer.live.noBout')}</span>
        )}
        <span className={`truncate text-muted ${COL.status}`}>
          {cm ? `${cm.round ? `R${cm.round} · ` : ''}${statusLabel('match', cm.status, t)}` : ''}
        </span>
        <span className={`truncate tabular-nums ${COL.time}`}>
          {timing.clock && <span className="text-foreground">{timing.clock}</span>}
          {timing.behind && (
            <span className={timing.warn ? 'text-warning' : 'text-muted'}>
              {timing.clock ? ' · ' : ''}
              {timing.behind}
            </span>
          )}
        </span>
        <span className={`truncate text-muted ${COL.scorer}`}>
          {row.scorer ? (
            <Link
              href={`/org/${slug}/events/${eventId}/staff`}
              className="relative z-10 hover:underline"
            >
              {row.scorer.name}
            </Link>
          ) : (
            t('organizer.live.state.no_scorer')
          )}
        </span>
        <span className={`text-muted ${COL.tablet}`}>
          {healthCellText(row, state, serverNowMs, locale, t)}
        </span>
        <span className={`truncate text-muted ${COL.next}`}>
          {row.nextUp ? (
            <Link
              href={`/org/${slug}/events/${eventId}/matches/${row.nextUp.matchId}`}
              className="relative z-10 hover:underline"
              title={t('organizer.live.nextLabel')}
            >
              {row.nextUp.label}
            </Link>
          ) : (
            '—'
          )}
        </span>
      </div>
      <DecisionAlerts
        row={row}
        onAck={onAckDecision}
        readOnly={readOnly}
        slug={slug}
        eventId={eventId}
      />
      {expanded && (
        <div id={detailId}>
          <BoardRowDetail
            row={row}
            nowMs={nowMs}
            serverNowMs={serverNowMs}
            eventSlug={eventSlug}
            accounts={accounts}
            onAssignScorer={onAssignScorer}
            onBoutChanged={onBoutChanged}
            readOnly={readOnly}
            slug={slug}
            eventId={eventId}
            t={t}
          />
        </div>
      )}
    </li>
  );
}
