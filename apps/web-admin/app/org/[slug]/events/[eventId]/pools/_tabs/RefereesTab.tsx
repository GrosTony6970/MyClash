'use client';

/**
 * RefereesTab — per-pool-phase referee assignment view.
 *
 * Built in R3 of the Staffing overhaul. The pool detail page previously
 * had no in-context surface for referee assignment — operators had to
 * click out to /referees#assignments to see who was on which pool. This
 * tab brings the assignment workflow into the pool detail page, scoped
 * to the current tournament's pools.
 *
 * Layout (top → bottom):
 *   1. PoolTimelineGrid — this tournament's pools grouped by start time.
 *      Lets the operator see "4 pools at 09:00, break, 4 at 10:30" and
 *      reason about parallel ref availability.
 *   2. Concurrent-pools list — pools (from other tournaments) whose
 *      time window overlaps with any pool in this tournament. Shows
 *      currently-assigned refs so the operator knows who's locked out.
 *   3. Slot cards per tournament pool — current assignment + Assign /
 *      Unassign buttons.
 *
 * The board itself — fetch, catalogues, assign/unassign/swap — lives in the
 * shared `useAssignmentBoard` hook, so this file is the pool-specific layout
 * and nothing else. The bracket and Swiss tabs read the same payload.
 */

import { useEffect, useMemo, useState } from 'react';
import { DEFAULT_EVENT_TIMEZONE, type AppLocale } from '@myclash/time';
import { useI18n } from '@myclash/next-i18n/client';
import { apiRequest } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';
import { ReadFailed } from '@/components/ReadFailed';
import { nameOrUnknown } from '@myclash/ui';
import { PoolTimelineGrid, type TimelinePool } from './_components/PoolTimelineGrid';
import { PoolSlotCard } from '../../referees/_components/PoolSlotCard';
import { BoardCandidatePicker } from '../../referees/_components/BoardCandidatePicker';
import { formatHHMM } from '../../referees/_components/format-hhmm';
import {
  useAssignmentBoard,
  type AssignmentBoardPool,
  type AssignmentBoardRoleSlot,
} from '../../referees/_components/useAssignmentBoard';
import { UncheckedInstructorsNotice } from '@/components/UncheckedFightersNotice';
import { countPlaces } from '../../referees/_components/place-holders';
import { poolsOfRound } from './round-pools';
import { poolWithRound } from '@/lib/pool-round-label';

interface Props {
  eventId: string;
  tournamentId: string;
  /** The pool round shown (S2 part 2): the tab staffs its Pools only. */
  round?: number;
  isReadOnly: boolean;
  /** The page says the rule-8 notice above its tabs: a team Tournament's does, so no card repeats it. */
  uncheckedSaidAbove: boolean;
}

export function RefereesTab({
  eventId,
  tournamentId,
  round = 1,
  isReadOnly,
  uncheckedSaidAbove,
}: Props) {
  const { locale, t } = useI18n();
  const {
    board,
    allBoardPools,
    loading,
    busy,
    error,
    note,
    skillNameById,
    skillColorById,
    liceNameById,
    reload,
    manualAssign,
    unassign,
  } = useAssignmentBoard(eventId, {
    loadFailed: t('organizer.poolsPage.refereesLoadFailed'),
    mutationFailed: t('organizer.poolsPage.refereesAssignFailed'),
  });
  const [picker, setPicker] = useState<{
    pool: AssignmentBoardPool;
    slot: AssignmentBoardRoleSlot;
  } | null>(null);
  // The Event's zone, so the timeline reads days and times on its clock. Same
  // read and same fallback as the Referees page: a failed fetch leaves the default.
  const [eventTz, setEventTz] = useState<string>(DEFAULT_EVENT_TIMEZONE);
  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<{ timezone?: string | null }>(getPublicApiUrl(), `/api/v1/events/${eventId}`, {
      signal: controller.signal,
    }).then((r) => {
      if (r.ok && r.data.timezone) setEventTz(r.data.timezone);
    });
    return () => controller.abort();
  }, [eventId]);

  const tournamentPools = useMemo(
    () => poolsOfRound(allBoardPools, tournamentId, round),
    [allBoardPools, tournamentId, round],
  );

  const timelinePools = useMemo<TimelinePool[]>(
    () =>
      // Pools only — bracket/finals matches are staffed in the bracket
      // section, so they don't belong on the pool timeline.
      allBoardPools
        .filter((p) => (p.kind ?? 'pool') === 'pool')
        .map((p) => ({
          id: p.id,
          name: p.name,
          tournamentId: p.tournamentId,
          tournamentName: p.tournamentName,
          round: p.poolRound ?? 1,
          tier: p.poolTier ?? null,
          scheduledStart: p.scheduledStart,
          scheduledEnd: p.scheduledEnd,
          liceName: p.liceId ? (liceNameById.get(p.liceId) ?? null) : null,
          filledSlotCount: countPlaces(p).filled,
          totalSlotCount: countPlaces(p).total,
        })),
    [allBoardPools, liceNameById],
  );

  /**
   * Scheduled units from OTHER tournaments whose time window overlaps a pool in this
   * one, for the panel that shows what runs alongside. Deliberately unfiltered by
   * `kind`: a bracket match at an overlapping time runs alongside just as a pool does.
   * Who may referee is not decided here — the server's one checker (ADR-016) already
   * sorted every candidate the picker shows, other Tournaments' duties included.
   */
  const concurrentPools = useMemo(() => {
    if (tournamentPools.length === 0) return [] as AssignmentBoardPool[];
    return allBoardPools.filter((other) => {
      if (other.tournamentId === tournamentId) return false;
      if (!other.scheduledStart || !other.scheduledEnd) return false;
      return tournamentPools.some((mine) => {
        if (!mine.scheduledStart || !mine.scheduledEnd) return false;
        const ms = new Date(mine.scheduledStart).getTime();
        const me = new Date(mine.scheduledEnd).getTime();
        const os = new Date(other.scheduledStart!).getTime();
        const oe = new Date(other.scheduledEnd!).getTime();
        return ms < oe && os < me;
      });
    });
  }, [allBoardPools, tournamentPools, tournamentId]);

  if (loading && !board) {
    return <p className="text-sm text-muted">{t('organizer.poolsPage.refereesLoading')}</p>;
  }
  if (!board && error) return <ReadFailed message={error} onRetry={() => void reload()} />;
  if (!board || tournamentPools.length === 0) {
    return (
      <div className="rounded-lg border-2 border-dashed border-border p-8 text-center">
        <p className="text-sm text-muted">{t('organizer.poolsPage.refereesEmpty')}</p>
      </div>
    );
  }

  return (
    <section className="space-y-4">
      {error && (
        <div className="rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">
          {error}
        </div>
      )}
      <UncheckedInstructorsNotice names={board.uncheckedInstructors} />
      {note && (
        <p role="status" className="text-sm text-muted">
          {note}
        </p>
      )}

      {/* This mount really is pool-only — see timelinePools above — so it
          keeps the pool-flavoured heading. */}
      <PoolTimelineGrid
        pools={timelinePools}
        title={t('organizer.poolsPage.refereesTimelineTitle')}
        emptyLabel={t('organizer.poolsPage.refereesTimelineEmpty')}
        timeZone={eventTz}
        eventId={eventId}
      />

      {concurrentPools.length > 0 && (
        <ConcurrentPoolsPanel pools={concurrentPools} locale={locale} timeZone={board.timeZone} />
      )}

      <section className="space-y-3">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">
          {t('organizer.poolsPage.refereesSlotCardsTitle')}
        </h3>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {tournamentPools.map((pool) => (
            <PoolSlotCard
              key={pool.id}
              pool={pool}
              liceName={pool.liceId ? (liceNameById.get(pool.liceId) ?? null) : null}
              timeZone={board.timeZone}
              isReadOnly={isReadOnly || board.locked}
              showUncheckedNotice={!uncheckedSaidAbove}
              busy={busy}
              skillNameById={skillNameById}
              skillColorById={skillColorById}
              onAssignClick={(slot) => setPicker({ pool, slot })}
              onUnassign={(assignmentId) => void unassign(assignmentId)}
            />
          ))}
        </div>
      </section>

      {picker && (
        <BoardCandidatePicker
          target={picker}
          manualAssign={manualAssign}
          busy={busy}
          skillNameById={skillNameById}
          onClose={() => setPicker(null)}
        />
      )}
    </section>
  );
}

// ── Subcomponents ─────────────────────────────────────────────────────────────
// PoolSlotCard moved to ../../referees/_components/PoolSlotCard.tsx so the
// event-level Assignments tab's timeslot grid renders the same card.

function ConcurrentPoolsPanel({
  pools,
  locale,
  timeZone,
}: {
  pools: AssignmentBoardPool[];
  locale: AppLocale;
  timeZone: string;
}) {
  const { t } = useI18n();

  return (
    <section className="rounded-lg border border-warning/30 bg-warning/10 p-4">
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-warning">
        {t('organizer.poolsPage.refereesConcurrentTitle')}
      </h3>
      <p className="mb-3 text-xs text-warning">
        {t('organizer.poolsPage.refereesConcurrentBody', { count: pools.length })}
      </p>
      <ul className="space-y-1 text-xs">
        {pools.map((pool) => {
          const assigned = pool.roleSlots
            .flatMap((s) => s.holders)
            .map((holder) => nameOrUnknown(holder.displayName, 'referee', t));
          return (
            <li key={pool.id} className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-foreground">
                {pool.tournamentName} · {poolWithRound(pool.name, pool.poolRound, t, pool.poolTier)}
                {pool.scheduledStart && (
                  <span className="ml-1 text-muted">
                    ({formatHHMM(pool.scheduledStart, locale, timeZone)})
                  </span>
                )}
              </span>
              <span className="text-foreground-secondary">
                {assigned.length > 0
                  ? assigned.join(', ')
                  : t('organizer.poolsPage.refereesUnassigned')}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
