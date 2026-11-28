'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { apiRequest, failureMessage, type ApiFailure } from '@myclash/api-client';
import { DEFAULT_EVENT_TIMEZONE } from '@myclash/time';
import { boardOpeningDay } from './board-day';
import { useRealtimeWithFallback } from '@/lib/supabase-browser';
import { detectConflicts, type Conflict } from './conflict-detection';
import { createRefetchGate, type RefetchGate } from './realtime-refetch-gate';
import {
  loadBootstrap,
  loadRefereeConflictInputs,
  loadScheduleAndProgramme,
  type BootstrapSource,
  type RefereeConflictInputsResult,
  type RefereeCrewConflictsResult,
} from './schedule-reads';
import { useRefereeCrewConflicts } from './useRefereeCrewConflicts';
import { buildRefereeConflictRows, type RefereeConflictRow } from './referee-conflict-rows';
import type { Lice, ProgrammeBlockRow, ScheduleMatch } from './schedule-types';

/**
 * Everything the schedule board READS: the bootstrap load, the two refetchers,
 * the realtime subscription, and the conflict derivation.
 *
 * The API calls themselves are in ./schedule-reads, which knows nothing about
 * React — this file is only the state and the lifecycle. Writes are elsewhere
 * again (./schedule-mutations), which is why `refetchScheduleAndBlocks` is
 * returned rather than kept private: a failed write's rollback IS a refetch.
 *
 * CONFLICTS ARE DERIVED, not stored. They used to be `useState` recomputed by
 * hand at twelve call sites, every one of them the same two lines: set the new
 * matches, then set conflicts from that same array. Twelve chances for a new
 * mutation path to update one and forget the other. There is now one
 * derivation, and forgetting it is not expressible.
 *
 * That also retires a workaround. The bootstrap could not use `eventTz` when
 * recomputing conflicts, because its own `setEventTz` had not flushed yet, so
 * it passed a zone read straight off the response and carried a comment saying
 * why. A derivation runs at render time, after both values have landed, so the
 * special case disappears instead of moving. The rule it protected is now a
 * test in schedule-reads.test.ts, since the comment that carried it is gone.
 */

/** Coalescing window for a burst of realtime events. */
const REFETCH_DEBOUNCE_MS = 1500;

/** Stable identity, so a board with no referee findings does not hand its
 *  consumers a fresh array on every render. */
const NO_REFEREE_CONFLICTS: RefereeConflictRow[] = [];

/**
 * Refresh when matches change elsewhere (scoring, another operator).
 *
 * The decision — debounce, and defer while a local write is in flight — is in
 * ./realtime-refetch-gate, which takes its timer functions as arguments and is
 * therefore the only part of this path with any test cover. This hook is the
 * lifecycle around it.
 *
 * The hook's 30 s poll runs even while the socket is up (ruling 110a). It covers
 * the unschedule-off-lice edge the `lice_id` filter cannot see, and a draft
 * Event's bouts, which the anonymous channel never carries. 30 s is still a long
 * wait, which is why the gate has to defer a suppressed refetch rather than drop it.
 *
 * Returns that gated re-read, for a change the socket cannot see.
 */
function useScheduleRealtime(args: {
  eventId: string;
  liceIds: string[];
  refetch: () => Promise<void>;
  isBusy: () => boolean;
}): () => void {
  const { eventId, liceIds, refetch, isBusy } = args;
  const refetchRef = useRef(refetch);
  // eslint-disable-next-line react-hooks/refs -- intentional render-time mirror of latest refetch fn for stable debounced callback
  refetchRef.current = refetch;
  const isBusyRef = useRef(isBusy);
  // eslint-disable-next-line react-hooks/refs -- intentional render-time mirror of latest busy flag for stable debounced callback
  isBusyRef.current = isBusy;
  // Built on the first event rather than during render. The gate closes over
  // the two mirrors above, and handing a ref-reader to a function while
  // rendering is the shape `react-hooks/refs` refuses — correctly: nothing
  // guarantees the callee waits for an event before calling it.
  const gateRef = useRef<RefetchGate | null>(null);
  const scheduleRefetch = useCallback(() => {
    gateRef.current ??= createRefetchGate({
      delayMs: REFETCH_DEBOUNCE_MS,
      isBusy: () => isBusyRef.current(),
      refetch: () => void refetchRef.current(),
      setTimer: (fn, ms) => window.setTimeout(fn, ms),
      clearTimer: (id) => window.clearTimeout(id),
    });
    gateRef.current.schedule();
  }, []);
  useRefetchAcrossCleanup(gateRef, scheduleRefetch);
  const liceIdsCsv = liceIds.join(',');
  useRealtimeWithFallback({
    channelName: `schedule-${eventId}`,
    table: 'matches',
    // Scoped to the event's lices — catches scoring/status changes + lice
    // placements. Never unfiltered: an empty set uses a sentinel that matches
    // nothing, rather than subscribing to every match in the database.
    filter: liceIdsCsv
      ? `lice_id=in.(${liceIdsCsv})`
      : 'lice_id=in.(00000000-0000-0000-0000-000000000000)',
    event: '*',
    onEvent: scheduleRefetch,
    onFallbackPoll: scheduleRefetch,
    fallbackPollMs: 30_000,
  });
  return scheduleRefetch;
}

/**
 * The pending timer used to outlive the component and fire a refetch into an
 * unmounted tree. Nothing surfaced it — the setters no-op after unmount — but
 * the request still went out. So the cleanup drops it. But React may clean up
 * and set up again while the board stays (Strict Mode as the page wakes up, a
 * hidden `<Activity>` shown again): the setup then arms the dropped refetch
 * again, or the board stays stale until the next event or the 30 s poll.
 */
function useRefetchAcrossCleanup(
  gateRef: RefObject<RefetchGate | null>,
  scheduleRefetch: () => void,
): void {
  const droppedRef = useRef(false);
  useEffect(() => {
    // The ref, not its value: the gate is built on the first event, after this setup.
    const gate = gateRef;
    if (droppedRef.current) scheduleRefetch();
    return () => {
      droppedRef.current = gate.current?.cancel() ?? false;
    };
  }, [gateRef, scheduleRefetch]);
}

export interface ScheduleData {
  lices: Lice[];
  matches: ScheduleMatch[];
  setMatches: React.Dispatch<React.SetStateAction<ScheduleMatch[]>>;
  days: string[];
  activeDay: string;
  setActiveDay: (day: string) => void;
  /** Event IANA timezone — the axis and every time are interpreted in it. */
  eventTz: string;
  loading: boolean;
  /** A failed READ. Distinct from a failed write: the board is empty and the
   *  operator retries, rather than showing something the server never took. */
  fetchError: string | null;
  setFetchError: (message: string | null) => void;
  programmeBlocks: ProgrammeBlockRow[];
  /** Derived from `matches` — never stored. */
  conflicts: Conflict[];
  /** Hard rule 8, per match, derived from `matches` — never stored. Empty
   *  while the referee read is in flight and after it is refused; the flag
   *  below tells the two apart. */
  refereeConflicts: RefereeConflictRow[];
  /** The referee read was refused. Without this, "no findings" and "we never
   *  managed to look" render identically, and the second one reads as safe. */
  refereeConflictsUnavailable: boolean;
  /** The OTHER half of hard rule 8: pool-scoped crews, re-read from the server
   *  rather than derived, so it lags and carries the time it was read. Null
   *  until the first read lands. See ./useRefereeCrewConflicts. */
  refereeCrewConflicts: RefereeCrewConflictsResult | null;
  refetchLices: () => Promise<void>;
  refetchScheduleAndBlocks: () => Promise<void>;
  /** Re-read soon, the way a realtime event does: debounced, and held while a
   *  local write is in flight, so the read cannot undo an optimistic move. */
  refetchWhenIdle: () => void;
}

export function useScheduleData(args: {
  eventId: string;
  apiUrl: string;
  /** True while a local write is in flight — suppresses the realtime refetch. */
  isBusy: () => boolean;
  /** The day the board showed before the page drew it again: it opens there. */
  keptDay?: string | null;
}): ScheduleData {
  const { eventId, apiUrl, isBusy } = args;
  // The day at mount: the board is drawn again to take a new one, never asked mid-life.
  const [keptDay] = useState(args.keptDay ?? null);
  const { t } = useI18n();
  const [lices, setLices] = useState<Lice[]>([]);
  const [matches, setMatches] = useState<ScheduleMatch[]>([]);
  const [days, setDays] = useState<string[]>([]);
  const [activeDay, setActiveDay] = useState<string>('');
  const [eventTz, setEventTz] = useState<string>(DEFAULT_EVENT_TIMEZONE);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [programmeBlocks, setProgrammeBlocks] = useState<ProgrammeBlockRow[]>([]);
  // null while the read is in flight. See the derivation below for why the
  // refusal is kept rather than collapsed to an empty payload.
  const [refereeInputs, setRefereeInputs] = useState<RefereeConflictInputsResult | null>(null);

  // Passed into the pure conflict module, which the i18n lint rule cannot reach
  // and which must not carry English of its own.
  const unknownFighterLabel = t('common.unknownName.fighter');
  const unknownRefereeLabel = t('common.unknownName.referee');
  const conflicts = useMemo(
    () => detectConflicts(matches, eventTz, unknownFighterLabel),
    [matches, eventTz, unknownFighterLabel],
  );
  // The referee half, derived beside the fighter half and for the same reason:
  // who referees what changes rarely, but WHEN each bout runs changes on every
  // drag, and the answer depends on both. Storing it would put the board one
  // forgotten setter away from a stale all-clear.
  const refereeConflicts = useMemo(() => {
    if (!refereeInputs?.ok) return NO_REFEREE_CONFLICTS;
    return buildRefereeConflictRows({
      matches,
      assignments: refereeInputs.assignments,
      registrations: refereeInputs.registrations,
      teamMembers: refereeInputs.teamMembers,
      rules: refereeInputs.rules,
      tz: eventTz,
      unknownPersonLabel: unknownRefereeLabel,
    });
  }, [matches, refereeInputs, eventTz, unknownRefereeLabel]);

  const refetchLices = useCallback(async (): Promise<void> => {
    // Silent by design: the lice strip keeps what it has, and every path that
    // calls this already reports its own failure.
    const r = await apiRequest<Lice[]>(apiUrl, `/api/v1/events/${eventId}/lices`);
    if (!r.ok) return;
    setLices(r.data.sort((a, b) => a.sortOrder - b.sortOrder));
  }, [apiUrl, eventId]);

  // The banner a failed re-read raised. The board is re-read every 30 s (ruling
  // 110a), so the next good re-read takes that banner down, and only that one: a
  // failed first load stays up.
  const refetchErrorRef = useRef<string | null>(null);
  const refetchScheduleAndBlocks = useCallback(async (): Promise<void> => {
    const result = await loadScheduleAndProgramme(apiUrl, eventId);
    // Also the rollback path after a failed write, so a silent skip would leave
    // the board showing state the server rejected — the exact failure `commit`
    // exists to prevent. A refusal has to be visible.
    if (!result.ok) {
      const message = readMessage(t, result.source, result.failure);
      refetchErrorRef.current = message;
      setFetchError(message);
      return;
    }
    const raised = refetchErrorRef.current;
    refetchErrorRef.current = null;
    if (raised !== null) setFetchError((current) => (current === raised ? null : current));
    setMatches(result.matches);
    setProgrammeBlocks(result.programmeBlocks);
  }, [apiUrl, eventId, t]);

  useEffect(() => {
    const controller = new AbortController();
    // No `.catch`: the read path returns its failures as values now, so the
    // only way this promise rejects is a bug in it. An abort arrives as a
    // failure whose message is null, which clears the banner rather than
    // writing "the user aborted a request" into it.
    void loadBootstrap(apiUrl, eventId, controller.signal).then((result) => {
      setLoading(false);
      if (!result.ok) return setFetchError(readMessage(t, result.source, result.failure));
      setFetchError(null);
      setLices(result.data.lices);
      setMatches(result.data.matches);
      setEventTz(result.data.timezone);
      setDays(result.data.days);
      const { days, timezone } = result.data;
      const opening = boardOpeningDay(days, timezone, new Date().toISOString(), keptDay);
      if (opening) setActiveDay(opening);
      setProgrammeBlocks(result.data.programmeBlocks);
    });
    return () => controller.abort();
  }, [eventId, apiUrl, t, keptDay]);

  // Its own effect, not a fifth bootstrap fetch: a refusal here must not blank
  // a board the operator can still schedule on. The refusal is stored rather
  // than dropped — leaving `refereeInputs` at null reads as "still loading"
  // instead of "unavailable", and an empty banner reads as "all clear".
  useEffect(() => {
    const controller = new AbortController();
    void loadRefereeConflictInputs(apiUrl, eventId, controller.signal).then((result) => {
      // The board unmounted, or moved to another event. Storing that would
      // make the banner say the referee check is unavailable for an event
      // nobody is looking at any more.
      if (!result.ok && result.failure?.kind === 'aborted') return;
      setRefereeInputs(result);
    });
    return () => controller.abort();
  }, [apiUrl, eventId]);

  // The lagging half. Keyed on `matches` because a moved card moves a pool's
  // window, which is what its answer is computed from.
  const { result: refereeCrewConflicts } = useRefereeCrewConflicts({
    apiUrl,
    eventId,
    matches,
    isBusy,
  });

  const liceIds = useMemo(() => lices.map((l) => l.id), [lices]);
  const refetchWhenIdle = useScheduleRealtime({
    eventId,
    liceIds,
    refetch: refetchScheduleAndBlocks,
    isBusy,
  });

  return {
    lices,
    matches,
    setMatches,
    days,
    activeDay,
    setActiveDay,
    eventTz,
    loading,
    fetchError,
    setFetchError,
    programmeBlocks,
    conflicts,
    refereeConflicts,
    refereeConflictsUnavailable: refereeInputs !== null && !refereeInputs.ok,
    refereeCrewConflicts,
    refetchLices,
    refetchScheduleAndBlocks,
    refetchWhenIdle,
  };
}

/**
 * Which endpoint refused, in the operator's language, and why.
 *
 * `null` when there is nothing to say: the board aborted the read itself, by
 * unmounting or by moving to another event. Both banners render only when they
 * hold a string, so that clears them.
 *
 * A switch rather than a key map on purpose. The i18n sweep resolves keys that
 * appear as string literals at the call site; indexing a lookup table by
 * `source` would hide all four from its forward check and orphan them in its
 * reverse one.
 *
 * (Writing that call shape out as an example here is itself enough to trip the
 * sweep — it matches source text, not syntax. Hence the prose.)
 */
function readMessage(
  t: ReturnType<typeof useI18n>['t'],
  source: BootstrapSource,
  failure: ApiFailure,
): string | null {
  const message = failureMessage(failure, t);
  if (message === null) return null;
  switch (source) {
    case 'lices':
      return t('organizer.schedulePage.grid.fetchLices', { message });
    case 'schedule':
      return t('organizer.schedulePage.grid.fetchSchedule', { message });
    case 'event':
      return t('organizer.schedulePage.grid.fetchEvent', { message });
    case 'programme':
      return t('organizer.schedulePage.grid.fetchProgramme', { message });
  }
}
