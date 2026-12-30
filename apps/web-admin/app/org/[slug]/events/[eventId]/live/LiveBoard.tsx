'use client';
import { useCallback, useState } from 'react';
import { SimulatedTimeBadge, useSecondsClock, useToast } from '@myclash/ui';
import { localeToBcp47 } from '@myclash/time';
import { useI18n } from '@myclash/next-i18n/client';
import { failureMessage, type ApiFailure } from '@myclash/api-client';
import { useRealtimeWithFallback } from '@/lib/supabase-browser';
import { getPublicApiUrl } from '@/lib/api-url';
import { useLiveBoard } from '@/lib/live-board/useLiveBoard';
import { groupBoardRows } from '@/lib/live-board/board-groups';
import { partitionByHealth, sortBoardRows } from '@/lib/live-board/live-board-state';
import { useBoardStates } from '@/lib/live-board/use-board-states';
import { BoardColumnHeadings, BoardRowView } from './BoardRowView';
import { BoardCard } from './BoardCard';
import { ReadFailed } from '@/components/ReadFailed';
import { BoardSummary } from './BoardSummary';
import type { BoardRow, MatchChange } from '@/lib/live-board/types';
import { useEventStatus } from '../_hooks/useEventStatus';

// One channel per lice (stable set). `matches` is scoped by lice_id (no
// event_id column), so we subscribe per lice and patch that lice's current
// match. Renders nothing — it is a subscription, not UI.
function LiceRealtime({
  liceId,
  onChange,
}: {
  liceId: string;
  onChange: (c: MatchChange) => void;
}) {
  useRealtimeWithFallback({
    channelName: `live-board-lice:${liceId}`,
    table: 'matches',
    filter: `lice_id=eq.${liceId}`,
    event: 'UPDATE',
    onEvent: ({ new: n }) => {
      if (!n) return;
      onChange({
        id: n['id'] as string,
        redScore: n['red_score'] as number,
        blueScore: n['blue_score'] as number,
        // A duel bout's duels won and its duel (call 44's pill); the flag stays the poll's.
        redRoundWins: n['red_round_wins'] as number,
        blueRoundWins: n['blue_round_wins'] as number,
        currentRound: n['current_round'] as number,
        status: n['status'] as string,
      });
    },
    // useLiveBoard already runs the 7s structural poll; the per-lice channel
    // is a score-cell overlay only, so its poll is a no-op.
    onFallbackPoll: () => {},
    fallbackPollMs: 7000,
  });
  return null;
}

export function LiveBoard({ slug, eventId }: { slug: string; eventId: string }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const sayRefusal = useCallback(
    (refusal: ApiFailure) => {
      const message = failureMessage(refusal, t, t('common.error'));
      if (message) toast.error(message);
    },
    [t, toast],
  );
  const {
    rows,
    progress,
    accounts,
    eventSlug,
    error,
    freshness,
    refetch,
    acknowledge,
    acknowledgeDecision,
    setLiceScorer,
    applyMatchChange,
  } = useLiveBoard(eventId, sayRefusal);
  const { isReadOnly } = useEventStatus(eventId);
  const [mode, setMode] = useState<'piste' | 'worst'>('piste');
  const [showHealthy, setShowHealthy] = useState(false);
  // One row expanded at a time, keyed by BOTH lice and bout so the panel
  // auto-collapses on rollover with no effect and no flicker: the moment the
  // poll swaps that lice's currentMatch, `isExpanded` simply stops matching.
  // A useEffect calling setExpanded(null) would violate set-state-in-effect
  // AND paint one stale frame first.
  const [expanded, setExpanded] = useState<{ liceId: string; matchId: string | null } | null>(null);

  // Subscribed once, at the root. The elapsed readouts tick at 1 Hz, so a
  // per-row subscription would re-render every row's subtree on every tick for
  // a value the row is handed anyway.
  const { nowMs, serverNowMs } = useSecondsClock(getPublicApiUrl());

  const stateOf = useBoardStates(rows, nowMs, serverNowMs);
  const isExpanded = (row: BoardRow): boolean =>
    expanded?.liceId === row.lice.id && expanded.matchId === (row.currentMatch?.id ?? null);
  const toggle = (row: BoardRow) =>
    setExpanded((prev) =>
      prev?.liceId === row.lice.id
        ? null
        : { liceId: row.lice.id, matchId: row.currentMatch?.id ?? null },
    );

  if (error === 'forbidden')
    return <p className="p-6 text-muted">{t('organizer.live.forbidden')}</p>;
  if (!rows && error)
    return <ReadFailed message={t('organizer.live.unread')} onRetry={() => void refetch()} />;
  if (!rows) return <p className="p-6 text-muted">{t('common.loading')}</p>;

  const sorted = sortBoardRows(rows, mode, stateOf);
  const { problems, healthy } = partitionByHealth(sorted, stateOf);
  const attentionCount = rows.filter((r) => r.attention || r.decisions.length > 0).length;

  return (
    <div className="p-4">
      <h1 className="mb-3 font-display text-2xl font-bold text-foreground sm:text-3xl">
        {t('organizer.eventHub.sections.live')}
      </h1>
      <SimulatedTimeBadge apiUrl={getPublicApiUrl()} t={t} bcp47Locale={localeToBcp47(locale)} />
      {/* per-lice realtime subscribers (render nothing) */}
      {rows.map((r) => (
        <LiceRealtime key={r.lice.id} liceId={r.lice.id} onChange={applyMatchChange} />
      ))}

      <BoardSummary
        rows={rows}
        stateOf={stateOf}
        attention={attentionCount}
        progress={progress}
        nowMs={nowMs}
        mode={mode}
        onModeChange={setMode}
        freshness={freshness}
        t={t}
      />

      {/* Wide table: every piste, all breakpoints ≥ md. Sectioned by venue and
          area only when the event actually runs across more than one — a
          header over the only section is chrome, not information. */}
      <div className="hidden md:block">
        {groupBoardRows(sorted).map((group) => (
          <section key={group.key}>
            {group.label && (
              <h2 className="mt-3 text-xs uppercase tracking-wide text-muted">{group.label}</h2>
            )}
            <BoardColumnHeadings t={t} />
            <ul className="divide-y divide-border">
              {group.rows.map((row) => (
                <BoardRowView
                  key={row.lice.id}
                  row={row}
                  state={stateOf(row)}
                  nowMs={nowMs}
                  serverNowMs={serverNowMs}
                  expanded={isExpanded(row)}
                  onToggle={() => toggle(row)}
                  eventSlug={eventSlug}
                  accounts={accounts}
                  onAssignScorer={setLiceScorer}
                  onBoutChanged={() => void refetch()}
                  readOnly={isReadOnly}
                  slug={slug}
                  eventId={eventId}
                  onAck={(id) => void acknowledge(id)}
                  onAckDecision={(id) => void acknowledgeDecision(id)}
                  t={t}
                />
              ))}
            </ul>
          </section>
        ))}
      </div>

      {/* Phone: problems first as stacked cards; healthy pistes folded away */}
      <div className="md:hidden">
        <ul className="divide-y divide-border">
          {problems.map((row) => (
            <BoardCard
              key={row.lice.id}
              row={row}
              state={stateOf(row)}
              nowMs={nowMs}
              serverNowMs={serverNowMs}
              slug={slug}
              eventId={eventId}
              onAck={(id) => void acknowledge(id)}
              onAckDecision={(id) => void acknowledgeDecision(id)}
              readOnly={isReadOnly}
              t={t}
            />
          ))}
        </ul>
        {healthy.length > 0 && (
          <>
            <button
              type="button"
              onClick={() => setShowHealthy((v) => !v)}
              aria-expanded={showHealthy}
              className="mt-2 flex w-full items-center gap-2 py-2 text-sm text-muted"
            >
              <span aria-hidden className="h-2.5 w-2.5 rounded-full bg-success" />
              {t('organizer.live.healthyFold', { count: healthy.length })}
              <span aria-hidden>{showHealthy ? '▾' : '▸'}</span>
            </button>
            {showHealthy && (
              <ul className="divide-y divide-border">
                {healthy.map((row) => (
                  <BoardCard
                    key={row.lice.id}
                    row={row}
                    state={stateOf(row)}
                    nowMs={nowMs}
                    serverNowMs={serverNowMs}
                    slug={slug}
                    eventId={eventId}
                    onAck={(id) => void acknowledge(id)}
                    onAckDecision={(id) => void acknowledgeDecision(id)}
                    readOnly={isReadOnly}
                    t={t}
                  />
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </div>
  );
}
