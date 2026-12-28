'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type SyntheticEvent,
} from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { poolWithRound } from '@/lib/pool-round-label';
import {
  ConfirmDialog,
  CsvExportMenu,
  accentClassFor,
  roundGroupName,
  statusLabel,
  useToast,
} from '@myclash/ui';
import { hhmmToMinutes, localeToBcp47, minutesIntoDayInZone, zonedDay } from '@myclash/time';
import { hhmmInZone } from './conflict-detection';
import {
  hasStartedStatus,
  resolveBlockAccent,
  type CsvFormat,
  type ScheduleChangeSummary,
  type SuggestConfig,
} from '@myclash/types';
import { planGroupDrop, type RunPauses } from './plan-group-drop';
import { computeHeaderRuns, type HeaderRunItem } from './compute-header-runs';
import { POOL_HEADER_SPAN, rowShiftForSlot } from './pool-header-layout';
import { UnscheduledPanel } from './UnscheduledPanel';
import { PersonConflictBanner } from './PersonConflictBanner';
import { RefereeConflictBanner } from './RefereeConflictBanner';
import { dayToShow } from './day-to-show';
import { asItIs, oneGesture, type InGesture } from './one-gesture';
import { UndoButtons, UndoMessageLine } from './UndoButtons';
import { useScheduleUndo, type PlanWrite, type ScheduleUndo } from './useScheduleUndo';
import { DetailedGridView } from './DetailedGridView';
import { draggedMatchIds, type DragPayload } from './drag-payload';
import { unscheduledPoolsOf } from './unscheduled-pools';
import type {
  HeaderRunGroup,
  Lice,
  ProgrammeBlockRow,
  ScheduleMatch,
  UnscheduledBracketRound,
} from './schedule-types';
import {
  blockLiceChange,
  liceSelectionChanged,
  runToUnschedule,
  runAsItStands,
} from './block-run-plans';
import { newBreakDraftFromCell } from './new-break-draft';
import { minutesToHHMM, programmeBlocksForDay } from './programme-block-slots';
import { previewDayDelay, suggestDayDelay } from './day-delay';
import { useAskedPiste } from './asked-piste';
import { DelayMessage, type DelayDone } from './DelayMessage';
import { RunningLateDialog } from './RunningLateDialog';
import { clampPanelWidth } from './panel-width';
import { useSchedulePrefs } from './useSchedulePrefs';
import {
  refusedDayOf,
  unschedulePlacements,
  useScheduleWrites,
  type Placement,
} from './useScheduleWrites';
import { useProgrammeBars } from './useProgrammeBars';
import {
  barWarningSlotSpan,
  matchSlotSpan,
  respaceBlockSlots,
  respaceWaiting,
  retimeBlockMinutes,
  type MinuteAssignment,
} from './block-geometry';
import type { DayToExtend } from './day-hours-refusal';
import type { BoardNames } from './piste-busy-refusal';
import { ReadFailed } from '@/components/ReadFailed';
import { RefusalBanner } from './RefusalBanner';
import { matchBelongsToDay, planMatchDrop, sameInstant } from './plan-match-drop';
import { useScheduleData } from './useScheduleData';
import { BlockGridView, type BgvBreak } from './BlockGridView';
import { BlockEditPopover, type BlockEditDraft } from './BlockEditPopover';
import { planRunWindowSave, sharedBoutLength } from './run-window';
import { computeLiceDrift } from './lice-drift';
import { scheduleToCsv } from './schedule-csv';
import { batchStart, distributeGroups, slotsOfBouts } from './auto-place';
import { detectLiceStacks } from './detect-overlaps';
import { detectBarCollisions } from './bar-collisions';
import {
  SLOT_MINUTES,
  axisMinutesToTime,
  hhmmToSlot,
  calendarHours,
  isoToAxisMinutes,
  isoToSlot,
  nowSlotForDay,
  slotToHHMM,
  slotToTime,
  snapSlot,
  zoomToSlotHeight,
  parseBracketRound,
  formatDayLabel,
  buildScheduleBlocks,
  sheetRestFor,
  type ScheduleBlock,
  computeGridEndSlot,
  deriveStartHour,
} from '@myclash/schedule-core';
import { getPublicApiUrl } from '@/lib/api-url';
import { openPrintWindow } from '@/lib/print-window';
import { downloadCsv } from '@/lib/csv-file';
import { LiceEditor } from './LiceEditor';
import { mutateSchedule } from './schedule-mutations';

// `computeVenueGroups` + the `VenueGroup` type now live in
// ./schedule-grid-geometry (shared with BlockGridView).
//
// `Lice`, `ProgrammeBlockRow` and `ScheduleMatch` now live in
// ./schedule-types, and `openMatchScoring` in ./open-match-scoring — both read
// by the extracted children as well as by this file.

// Geometry constants + slot helpers (slotToTime / isoToSlot /
// formatSlotTime / computeVenueGroups …) live in the shared
// @myclash/schedule-core package.
//
// The axis extent is NOT a constant here any more — see `gridEndSlot`, which
// is the closing hour of the day on screen and grows to cover the latest block.

// Stable empty set for the block grid's conflict/overlap tint props until S7b
// computes the real ones (avoids a new-ref churn each render).
const EMPTY_STRING_SET: Set<string> = new Set();

// `eachDay` / `formatDayLabel` live in @myclash/schedule-core (shared
// with the workshop schedule board). Imported at the top of this module.

/** A drag that must not start: the browser drops it, and the board never hears of it. */
function cancelDrag(event: SyntheticEvent) {
  event.preventDefault();
  event.stopPropagation();
}

/**
 * One view of the board, closed on an archived Event (ruling 377): the server
 * refuses every save its buttons, a resize or a double-click sends. It closes
 * the view's form controls and stops those two gestures. A save behind a plain
 * click on something that is no form control is closed where it is wired.
 */
/** What the question before a run is cleared needs of it, from either view. */
type RunToClear = Pick<HeaderRunGroup, 'label' | 'tournamentName' | 'matchIds'>;

function BoardView({ readOnly, children }: { readOnly: boolean; children: ReactNode }) {
  const stop = readOnly ? (event: SyntheticEvent) => event.stopPropagation() : undefined;
  return (
    <fieldset
      disabled={readOnly}
      className="contents"
      onPointerDownCapture={stop}
      onDoubleClickCapture={stop}
    >
      {children}
    </fieldset>
  );
}

export function ScheduleGrid({
  slug,
  eventId,
  onProgrammeMutated,
  configurePanel,
  sheetVersion,
  keptDay,
  askedPiste,
  firstDraw,
  onDayChange,
  readOnly,
  planSheet,
  hoursSheet,
  onExtendDay,
  onPlanWriteReady,
}: {
  slug: string;
  eventId: string;
  /**
   * Fired after a programme-block mutation that the Configure panel
   * should refetch (block delete from the inline ×, block drag-move
   * cascade). Symmetric to ProgrammePlanner's onBlocksChanged →
   * gridRefreshKey nonce; the page bumps a `programmeRefreshKey`
   * nonce here and threads it to the planner so it re-runs its
   * mount fetch.
   */
  onProgrammeMutated?: () => void;
  /** Configure (ProgrammePlanner) rendered in the right sidebar under
   *  the Unscheduled list. Owned by the page so its generate/refresh
   *  nonces stay intact; the grid just places it. */
  configurePanel?: ReactNode;
  /** The planner's sheet, for the gap and the rest of a Pool dropped for the first time. Null until it
   *  is read: such a Pool is then laid with no pause, as the planner says it has no sheet. */
  planSheet: SuggestConfig | null;
  /** The sheet as the server has it: the board shows the hours of its day (ruling 1878). Null until it
   *  is read. */
  hoursSheet: SuggestConfig | null;
  /** Makes one day longer, after a drop outside its hours. Answers why it was not saved, or null. */
  onExtendDay: (day: DayToExtend, isOnlyDay: boolean) => Promise<string | null>;
  /** Bumped by the page after each planner sheet save. The board re-reads on it. */
  sheetVersion?: number;
  /** The day shown before the page drew the board again (after a Generate or a Save). */
  keptDay?: string | null;
  /** False once the page drew the board again, after a Generate: the organiser is at the setup. */
  firstDraw: boolean;
  /** The piste of the link that opened the page (`?piste=`, from Live): it is brought into view. */
  askedPiste: string | null;
  /** Told each day the board shows, so the page can hand it back as `keptDay`. */
  onDayChange?: (day: string) => void;
  /** The Event is archived: no drag or resize starts, and the board offers no save. */
  readOnly: boolean;
  /** Handed the board's `onWrite`, for the planner beside it: its writes change the plan too. */
  onPlanWriteReady: (planWrite: PlanWrite) => void;
}) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const apiUrl = getPublicApiUrl();

  // The read half and the write half each need something from the other: a
  // refused write rolls back by re-reading the server, and the realtime
  // subscription suppresses itself while a write is in flight. Hooks cannot be
  // mutually recursive, so exactly one of those edges goes through a ref. This
  // is that edge, kept here in the composition root rather than inside either
  // hook, where it would look like an implementation detail of one of them.
  const refetchRef = useRef<() => Promise<void>>(() => Promise.resolve());
  const rollback = useCallback(() => refetchRef.current(), []);
  // The same edge, for the names a refusal says.
  const namesRef = useRef<BoardNames>({ matches: [], lices: [] });
  const boardNames = useCallback(() => namesRef.current, []);
  // And for the history of Undo, which reads itself again after each write.
  const historyRef = useRef<ScheduleUndo | null>(null);
  const onWrite = useCallback(() => historyRef.current?.started() ?? (() => {}), []);
  useEffect(() => onPlanWriteReady(onWrite), [onPlanWriteReady, onWrite]);
  const {
    saving,
    saveError,
    setSaveError,
    refusedDay,
    isBusy,
    track,
    savePlacements,
    describeSaveError,
    commit,
    saveRunWindow,
  } = useScheduleWrites({ apiUrl, eventId, refetch: rollback, names: boardNames, onWrite });

  // Everything the board reads: bootstrap, the two refetchers, realtime, and
  // the conflict derivation. See ./useScheduleData.
  const {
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
    bootError,
    bootAgain,
    programmeBlocks,
    conflicts,
    personCheckUnavailable,
    refereeConflicts,
    refereeConflictsUnavailable,
    refereeCrewConflicts,
    refetchLices,
    refetchScheduleAndBlocks,
    refetchWhenIdle,
  } = useScheduleData({ eventId, apiUrl, isBusy, keptDay });
  useEffect(() => {
    if (activeDay) onDayChange?.(activeDay);
  }, [activeDay, onDayChange]);
  // eslint-disable-next-line react-hooks/refs -- render-time mirror closing the read/write cycle described above
  refetchRef.current = refetchScheduleAndBlocks;
  // eslint-disable-next-line react-hooks/refs -- render-time mirror, as above
  namesRef.current = { matches, lices };

  // A saved planner sheet changes no Match row, so the realtime binding on
  // `matches` never fires for it. The board will read bout lengths from the sheet
  // (ADR-018), so it re-reads after each save. The read goes through the realtime
  // gate, so one landing mid-drag cannot undo the drag. The version this mount
  // started from is not a save: the page keeps it across grid remounts.
  const seenSheetVersion = useRef(sheetVersion);
  useEffect(() => {
    if (sheetVersion === seenSheetVersion.current) return;
    seenSheetVersion.current = sheetVersion;
    refetchWhenIdle();
  }, [sheetVersion, refetchWhenIdle]);

  /** The last delay saved here: a ready message tells the people it moves (UX U12). */
  const [delayDone, setDelayDone] = useState<DelayDone | null>(null);

  /** Undo or Redo moved the plan: read it again, and go to the day it moved on (ruling 1860). */
  const showWhere = useCallback(
    (goesTo: ScheduleChangeSummary['goesTo']): void => {
      const day = dayToShow(goesTo, { days, activeDay, dayOf: (at) => zonedDay(at, eventTz) });
      if (day) setActiveDay(day);
      // An undone delay is told to nobody.
      setDelayDone(null);
      onProgrammeMutated?.();
      void refetchScheduleAndBlocks();
    },
    [days, activeDay, eventTz, setActiveDay, onProgrammeMutated, refetchScheduleAndBlocks],
  );
  const history = useScheduleUndo({ apiUrl, eventId, readOnly, commit, onMoved: showWhere });
  // eslint-disable-next-line react-hooks/refs -- render-time mirror, as the two above
  historyRef.current = history;

  /**
   * Which day of the event is on screen, as the index the programme endpoints
   * key by. Negative when there is no active day yet — the same answer the two
   * readers below used to reach by their own `days.indexOf`, one of them behind
   * an extra empty-string guard that `indexOf` already gives for free.
   */
  const activeDayIndex = useMemo(() => days.indexOf(activeDay), [days, activeDay]);
  const openHours = useMemo(
    () => calendarHours(hoursSheet, activeDayIndex),
    [hoursSheet, activeDayIndex],
  );

  /**
   * The axis ORIGIN: the hour the day on screen opens (ruling 1878), or the first bar or bout it holds when
   * that is earlier — the mirror of `gridEndSlot` below.
   *
   * Nothing may be hidden: both converters put anything earlier than the origin on slot 0, so a 07:30
   * bout would RENDER at 08:00, and dragging a neighbour would then write that wrong time back.
   *
   * Declared here, above the two closures below, because they capture it.
   */
  const gridStartHour = useMemo(
    () =>
      deriveStartHour(
        matches.flatMap((m) =>
          m.liceId && m.scheduledAt && matchBelongsToDay(m.scheduledAt, activeDay, eventTz)
            ? [m.scheduledAt]
            : [],
        ),
        programmeBlocks.filter((b) => b.dayIndex === activeDayIndex).map((b) => b.startTime),
        eventTz,
        openHours.firstHour,
      ),
    [matches, programmeBlocks, activeDay, activeDayIndex, eventTz, openHours],
  );

  // Thin closures so the many grid call sites stay 2-arg; both resolve the
  // axis in the event timezone (not the browser's) and on the derived origin.
  const slotToTimeTz = useCallback(
    (slot: number, day: string) => slotToTime(slot, day, eventTz, gridStartHour),
    [eventTz, gridStartHour],
  );
  const isoToSlotTz = useCallback(
    (iso: string, day: string) => isoToSlot(iso, day, eventTz, gridStartHour),
    [eventTz, gridStartHour],
  );
  // The same axis in exact minutes. Every gesture MOVES bouts by these; the
  // slot pair above only draws them (see `matchSlotSpan`).
  const isoToAxisMinutesTz = useCallback(
    (iso: string, day: string) => isoToAxisMinutes(iso, day, eventTz, gridStartHour),
    [eventTz, gridStartHour],
  );
  const axisMinutesToTimeTz = useCallback(
    (minutes: number, day: string) => axisMinutesToTime(minutes, day, eventTz, gridStartHour),
    [eventTz, gridStartHour],
  );

  // ── Derived geometry ──────────────────────────────────────────────────────
  //
  // Declared here, above every write handler, because three of them read
  // `gridEndSlot`: beginBlockResize, handleDrop and handleGroupDrop.
  //
  // It used to sit ~1000 lines BELOW those three, and that was fine — a closure
  // captures the binding, not the value, and an event handler only runs after
  // the render that initialised it. What is NOT fine is handing `gridEndSlot`
  // to a hook, because the call evaluates its arguments during render: one line
  // of `useScheduleMutations({ gridEndSlot })` above the const throws
  // `ReferenceError: Cannot access 'gridEndSlot' before initialization` and
  // blanks the board. `tsc` reports nothing either way.
  //
  // So the order below is load-bearing, not tidiness: data, then geometry, then
  // the writes that depend on it. Keep new derivations in that band.
  const scheduledOnActiveDay = useMemo(
    () =>
      matches.filter(
        (m) => m.scheduledAt && m.liceId && matchBelongsToDay(m.scheduledAt, activeDay, eventTz),
      ),
    [matches, activeDay, eventTz],
  );

  // How far a drop may push the others: to midnight, never to the closing hour. A push past the end of the
  // day is the server's to refuse, with the hours that would hold it (ruling 1877): stopped here, it would
  // send the earlier bouts up instead.
  const midnightOnAxis = (24 - gridStartHour) * 60;

  // The bouts that have started keep their place, when they have one: every gesture leaves them out, and the server
  // refuses a batch that moves one (ruling 1851).
  const startedIds = useMemo(
    () =>
      new Set(
        matches
          .filter((m) => hasStartedStatus(m.status) && m.liceId && m.scheduledAt)
          .map((m) => m.id),
      ),
    [matches],
  );
  const clearableOnActiveDay = scheduledOnActiveDay.filter((m) => !startedIds.has(m.id));
  // Placed by hand: Generate leaves them, and each shows a pin that frees it (ruling 1852).
  const pinnedIds = useMemo(
    () =>
      new Set(
        matches
          .filter((m) => m.pinned && m.liceId && m.scheduledAt && !hasStartedStatus(m.status))
          .map((m) => m.id),
      ),
    [matches],
  );

  // ── Block view model (one block per pool / bracket round) ─────────────────
  const dayBlocks = useMemo(
    () =>
      buildScheduleBlocks(
        scheduledOnActiveDay.map((m) => ({
          id: m.id,
          liceId: m.liceId,
          scheduledAt: m.scheduledAt,
          poolId: m.poolId,
          poolName: m.poolName,
          roundCode: m.roundCode,
          phaseType: m.phaseType,
          tournamentName: m.tournamentName,
          redFighterName: m.redFighterName,
          blueFighterName: m.blueFighterName,
          durationMinutes: m.durationMinutes,
          status: m.status,
        })),
        (token) => roundGroupName(token, t),
      ),
    [scheduledOnActiveDay, t],
  );

  // Slice 7: programme blocks (admin / break) scoped to the active day,
  // with their start/end converted into grid slot indices for rendering.
  const blocksOnActiveDay = useMemo(() => {
    if (activeDayIndex < 0)
      return [] as Array<ProgrammeBlockRow & { startSlot: number; span: number }>;
    return programmeBlocksForDay(programmeBlocks, activeDayIndex, gridStartHour);
  }, [programmeBlocks, activeDayIndex, gridStartHour]);

  // The board's visible vertical extent is the day's own closing hour (ruling 1878), and grows to cover
  // the latest block/break. BOTH views use it — the detailed grid used to
  // keep a fixed 08:00–20:00 window, so a 21:00 final rendered in an implicit
  // row with no time label and no drop target behind it: visible, unreadable
  // and impossible to move.
  const gridEndSlot = useMemo(() => {
    // A run's real end, rounded UP to a row: an 8-minute bout at 19:54 ends at
    // 20:02, and an axis that stopped at 20:00 had no room to push it into.
    const blockEndSlots = dayBlocks.map((b) =>
      Math.ceil(isoToAxisMinutesTz(b.endIso, activeDay) / SLOT_MINUTES),
    );
    const breakEndSlots = blocksOnActiveDay
      .filter((b) => b.blockType !== 'competition')
      .map((b) => b.startSlot + b.span);
    const dayEndHHMM = blocksOnActiveDay.reduce<string | null>(
      (max, b) => (max && max >= b.endTime ? max : b.endTime),
      null,
    );
    return computeGridEndSlot({
      blockEndSlots,
      breakEndSlots,
      dayEndHHMM,
      startHour: gridStartHour,
      openUntil: openHours.end,
    });
  }, [dayBlocks, blocksOnActiveDay, activeDay, isoToAxisMinutesTz, gridStartHour, openHours]);

  /**
   * Every write to a programme bar — break, admin slot, workshop band — plus the
   * state those writes need while they are in flight. See ./useProgrammeBars.
   *
   * This call MUST stay below `gridEndSlot`: a hook call evaluates its arguments
   * during render, and the resize clamp reads it. One line higher throws
   * `Cannot access 'gridEndSlot' before initialization` and blanks the board,
   * with `tsc` clean either way. That is the data → geometry → writes order the
   * band above documents.
   */
  const bars = useProgrammeBars({
    apiUrl,
    eventId,
    dayIndex: activeDayIndex,
    gridStartHour,
    gridEndSlot,
    commit,
    refetch: refetchScheduleAndBlocks,
    onProgrammeMutated,
  });
  const {
    movingBlockId,
    deletingBlockId,
    pendingBlockDelete,
    setPendingBlockDelete,
    resizingBlock,
    editingBreak,
    setEditingBreak,
    creatingBreak,
    setCreatingBreak,
    blockEditBusy,
    moveBlockTo,
    deleteBlock,
    beginBlockResize,
    saveBreakEdit,
    resizeBreakTimeTo,
    resizeBreakStartTo,
    createBreakBlock,
    delayRestOfDay,
    delayingDay,
  } = bars;
  const [pendingDelay, setPendingDelay] = useState(false);

  // Slice 3 of the schedule overhaul: clear every match on the active
  // day with a confirm gate. `clearing` doubles as the modal flag and
  // the in-flight busy state for the confirm button.
  const [clearingDay, setClearingDay] = useState(false);
  const [pendingClear, setPendingClear] = useState(false);
  // Slice 4: "now" marker. Tick every 60 s so the line moves through
  // the day while the operator has the grid open. We only render the
  // line when the active day is today — past/future days don't show
  // anything (see nowSlot useMemo below).
  const [now, setNow] = useState<Date>(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  // The five preferences that survive a reload (panel collapsed/width, zoom,
  // hall filter, Blocks or Detailed). localStorage-backed via useSyncExternalStore
  // — see ./useSchedulePrefs for why that rather than useState + a sync effect.
  const {
    panelCollapsed,
    setPanelCollapsed,
    panelWidth,
    setPanelWidth,
    slotHeightPx,
    setSlotHeightPx,
    venueFilter: storedFilter,
    setVenueFilter,
    viewMode,
    setViewMode,
  } = useSchedulePrefs();
  // Tournament legend focus — clicking a chip dims the other tournaments.
  const [focusedTournament, setFocusedTournament] = useState<string | null>(null);

  // Distinct venues across this event's lices → the filter dropdown options.
  const venueFilterOptions = useMemo(() => {
    const byId = new Map<string, string>();
    let hasNoVenue = false;
    for (const l of lices) {
      if (l.venues?.id) byId.set(l.venues.id, l.venues.name);
      else hasNoVenue = true;
    }
    return { venues: [...byId].map(([id, name]) => ({ id, name })), hasNoVenue };
  }, [lices]);
  // The lices the block board renders after the per-hall filter. Blocks whose
  // lices are all hidden are skipped by BlockGridView. A stale/empty filter
  // (e.g. a venue removed from the event) falls back to showing all lices.
  useAskedPiste(askedPiste, lices);
  // The filter of the last visit hid the piste a link asks for: every hall shows until one is picked here.
  const [filterPicked, setFilterPicked] = useState(false);
  const askedVenue = lices.find((l) => l.id === askedPiste)?.venues?.id ?? 'none';
  const hidesAsked =
    askedPiste !== null && !filterPicked && storedFilter !== 'all' && storedFilter !== askedVenue;
  const venueFilter = hidesAsked ? 'all' : storedFilter;
  const visibleLices = useMemo(() => {
    if (venueFilter === 'all') return lices;
    if (venueFilter === 'none') {
      const none = lices.filter((l) => !l.venues?.id);
      return none.length ? none : lices;
    }
    const filtered = lices.filter((l) => l.venues?.id === venueFilter);
    return filtered.length ? filtered : lices;
  }, [lices, venueFilter]);

  /**
   * The hall filter, rendered by BOTH views.
   *
   * It used to live inside the Blocks-only fragment, so switching to Detailed
   * hid the control while `venueFilter` stayed set in localStorage — the
   * operator lost the filter with no way to see or clear it, and the Detailed
   * grid ignored it anyway.
   */
  const hallFilterControl =
    venueFilterOptions.venues.length + (venueFilterOptions.hasNoVenue ? 1 : 0) > 1 ? (
      <label className="flex items-center gap-1 text-muted">
        <span className="text-[11px] font-medium">
          {t('organizer.schedulePage.grid.hallLabel')}
        </span>
        <select
          value={venueFilter}
          onChange={(e) => {
            setFilterPicked(true);
            setVenueFilter(e.target.value);
          }}
          className="rounded border border-border px-1.5 py-0.5 text-[11px]"
        >
          <option value="all">{t('organizer.schedulePage.grid.allHalls')}</option>
          {venueFilterOptions.venues.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name}
            </option>
          ))}
          {venueFilterOptions.hasNoVenue && (
            <option value="none">{t('organizer.schedulePage.blockGrid.noVenue')}</option>
          )}
        </select>
      </label>
    ) : null;

  function beginPanelResize(ev: React.PointerEvent<HTMLDivElement>) {
    ev.preventDefault();
    const handle = ev.currentTarget;
    handle.setPointerCapture(ev.pointerId);
    const startX = ev.clientX;
    const startW = panelWidth;
    function onMove(e: PointerEvent) {
      setPanelWidth(clampPanelWidth(startW + (e.clientX - startX)));
    }
    function cleanup(e: PointerEvent) {
      handle.releasePointerCapture(e.pointerId);
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onUp);
      handle.removeEventListener('pointercancel', onUp);
    }
    function onUp(e: PointerEvent) {
      cleanup(e);
    }
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
    handle.addEventListener('pointercancel', onUp);
  }
  // Selected (ticked) unscheduled groups for batch scheduling.
  const [tickedKeys, setTickedKeys] = useState<Set<string>>(() => new Set());
  function toggleTicked(key: string) {
    setTickedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }
  const [dragOverLiceId, setDragOverLiceId] = useState<string | null>(null);
  /**
   * The one thing being dragged. See ./drag-payload for why there is one slot
   * and not six.
   *
   * Held in a ref rather than state on purpose: a drag payload is read by drop
   * handlers, never rendered, and re-rendering the whole board on dragstart
   * would cost a frame in the middle of a gesture.
   */
  const drag = useRef<DragPayload | null>(null);
  const beginDrag = useCallback((payload: DragPayload) => {
    drag.current = payload;
  }, []);
  const endDrag = useCallback(() => {
    drag.current = null;
  }, []);
  /** Read and consume — a payload is spent by the drop that acts on it. */
  const takeDrag = useCallback((): DragPayload | null => {
    const payload = drag.current;
    drag.current = null;
    return payload;
  }, []);
  // Highlighted drop target while the operator drags. Drives the
  // blue ring on the hovered cell plus a HH:MM · lice-name pill so
  // the operator can aim the drop instead of guessing. Cleared on
  // drop, on cell-leave, and on drag-cancel.
  const [dragOverCell, setDragOverCell] = useState<{ liceId: string; slot: number } | null>(null);
  // Why a group schedule failed: the server's reason for a re-fan across Lices,
  // or one general line when some of the ticked groups did not schedule.
  // With the day to make longer, when that is the way out.
  const [groupRefusal, setGroupRefusal] = useState<{
    reason: string;
    day: DayToExtend | null;
  } | null>(null);

  // Slice C: inline "Add lice" form. Toggled by the toolbar button;
  // POSTs to /events/:id/lices then refetches the lice list so the
  // new column appears live.
  const [showAddLice, setShowAddLice] = useState(false);
  const [newLiceName, setNewLiceName] = useState('');
  const [newLiceColor, setNewLiceColor] = useState('#ef4444');
  const [addLiceBusy, setAddLiceBusy] = useState(false);
  const [addLiceError, setAddLiceError] = useState<string | null>(null);

  // The lice whose venue/area is being edited, or null. The editor is its
  // own component — grid.tsx is long enough.
  const [editingLice, setEditingLice] = useState<Lice | null>(null);

  async function addLice() {
    const name = newLiceName.trim();
    if (!name) {
      setAddLiceError(t('admin.common.nameRequired'));
      return;
    }
    setAddLiceBusy(true);
    setAddLiceError(null);
    try {
      // Tracked, not committed: this owns its own error line under the form, and
      // routing it through `commit` would move that message to the save banner.
      // The board still has to count it as busy — it adds a column.
      await track(() =>
        mutateSchedule(`${apiUrl}/api/v1/events/${eventId}/lices`, {
          method: 'POST',
          body: { name, colorHex: newLiceColor, sortOrder: lices.length },
        }),
      );
      await refetchLices();
      setNewLiceName('');
      setShowAddLice(false);
    } catch (err) {
      // Read through the same describer as the save banner. The reason a lice
      // is refused — a duplicate name, an archived event — used to survive only
      // because the transport put it on `Error.message`.
      setAddLiceError(describeSaveError(err, t('admin.common.addLiceFailed')));
    } finally {
      setAddLiceBusy(false);
    }
  }

  const pauses: RunPauses = {
    gap: (planSheet?.matchGapSeconds ?? 0) / 60,
    restOf: (tournamentId) => (planSheet ? sheetRestFor(planSheet, tournamentId) : 0),
  };

  /** The pin of a card or a block: the bouts stay where they are, and the next Generate may move
   *  them. */
  function freeBouts(matchIds: string[]): void {
    const ids = new Set(matchIds);
    setMatches(matches.map((m) => (ids.has(m.id) ? { ...m, pinned: false } : m)));
    void commit(() =>
      mutateSchedule(`${apiUrl}/api/v1/events/${eventId}/schedule/free`, {
        method: 'POST',
        body: { matchIds },
      }),
    );
  }

  /** A gesture on bouts that have all started moves nothing: it says why. */
  function saySomeStarted(): void {
    setSaveError(t('organizer.schedulePage.grid.startedStay'));
  }

  /** Minute assignments → where each bout now sits, as the board and the API
   *  hold it. The moving maths is in ./block-geometry and ./plan-match-drop;
   *  only the timezone belongs to the component. Declared above its readers — see
   *  `handleDrop`. */
  const placedAt = (assignments: MinuteAssignment[]) =>
    assignments.map((a) => ({
      id: a.id,
      liceId: a.liceId,
      scheduledAt: axisMinutesToTimeTz(a.atMinutes, activeDay),
    }));

  /**
   * Group drop: a Pool, a bracket round or a block, dropped with its top left at
   * `atMinutes` on the target lice. Where each bout goes, and what it pushes, is
   * decided in ./plan-group-drop: the shape is kept, the rest of a Pool too.
   *
   * Resolves false when a write was refused (the board has re-read by then), so
   * the run window can stop before it re-times a run that did not move.
   */
  async function handleGroupDrop(
    groupMatchIds: Set<string>,
    targetLiceId: string,
    atMinutes: number,
    onOneLice = false,
    inGesture = asItIs,
  ): Promise<boolean> {
    if (!activeDay) return false;
    setGroupRefusal(null);

    const plan = planGroupDrop({
      matches,
      groupIds: groupMatchIds,
      targetLiceId,
      atMinutes,
      liceIds: visibleLices.map((l) => l.id),
      onOneLice,
      day: activeDay,
      tz: eventTz,
      gridEndMinutes: midnightOnAxis,
      minuteOf: (iso) => isoToAxisMinutesTz(iso, activeDay),
      pauses,
    });
    if (!plan) {
      saySomeStarted();
      return false;
    }
    // A drop that moved nothing sends nothing: the server refuses an empty batch.
    if (!plan.moved) {
      if (plan.groupIds.size < groupMatchIds.size) saySomeStarted();
      return true;
    }
    // Applied at once, then saved as ONE batch the server checks as a whole: a refusal re-reads the
    // server. The whole run is placed by hand, the bouts that did not have to move too; the ones it
    // pushed are not.
    const rows: Placement[] = placedAt(plan.rows).map(({ id, ...placed }) => ({
      matchId: id,
      ...placed,
      ...(plan.groupIds.has(id) ? { pinned: true } : {}),
    }));
    const byId = new Map(rows.map(({ matchId, ...placed }) => [matchId, placed]));
    setMatches(matches.map((m) => ({ ...m, ...(byId.get(m.id) ?? {}) })));
    return commit(() => savePlacements(rows, inGesture));
  }

  /** Pool drop — all of the pool's matches as one group. */
  function handlePoolDrop(poolId: string, targetLiceId: string, atMinutes: number) {
    const ids = new Set(matches.filter((m) => m.poolId === poolId).map((m) => m.id));
    return handleGroupDrop(ids, targetLiceId, atMinutes);
  }

  /**
   * A drop on one Detailed-view cell.
   *
   * MUST stay below `handleGroupDrop` and `handlePoolDrop`. It is
   * passed to `DetailedGridView` as a prop, so the React Compiler has to capture
   * it into a memoized context — and a forward reference to a hoisted `function`
   * declaration makes it give up on the WHOLE component:
   * `Todo: [PruneHoistedContexts] Rewrite hoisted function references`.
   *
   * The cost is silent. A bailout is not reported by the recommended rule set,
   * it just stops every compiler-backed lint rule from analysing this file — the
   * three `react-hooks/refs` suppressions below turn into "unused directive"
   * warnings, and a genuine ref write during render stops being flagged at all.
   * Verified by probing with a deliberate one.
   *
   * The reference was harmless while this was only called from an inline arrow
   * inside the JSX. Moving the cells into their own component is what made it
   * matter, which is why nothing caught it earlier.
   */
  function handleDrop(liceId: string, slot: number) {
    // Land on the 15-min grid (the axis still renders in 5-min slots).
    slot = snapSlot(slot);
    const payload = takeDrag();
    if (!payload) return;
    switch (payload.kind) {
      // A programme bar spans every lice column, so any cell on the target
      // row is a valid landing and the lice is irrelevant.
      case 'block':
        void moveBlockTo(payload.id, slot);
        return;
      case 'pool':
        void handlePoolDrop(payload.poolId, liceId, slot * SLOT_MINUTES);
        return;
      case 'bracketRound':
        void handleGroupDrop(new Set(payload.matchIds), liceId, slot * SLOT_MINUTES);
        return;
      // The Blocks view's own payloads. Only one view is mounted at a time so
      // neither can reach this handler; they are named rather than swept into
      // a `default:` so the next kind added has to be routed here on purpose.
      case 'viewBlock':
      case 'viewBreak':
        return;
      case 'match':
        break;
    }
    const match = payload.match;
    if (!activeDay) return;
    if (startedIds.has(match.id)) {
      saySomeStarted();
      return;
    }
    // Where the dropped match and every neighbour it displaces end up. The
    // cascade arithmetic is in ./plan-match-drop; only the timezone is ours.
    const plan = planMatchDrop({
      matches,
      dropped: match,
      targetLiceId: liceId,
      dropAtMinutes: slot * SLOT_MINUTES,
      day: activeDay,
      tz: eventTz,
      gridEndMinutes: midnightOnAxis,
      minuteOf: (iso) => isoToAxisMinutesTz(iso, activeDay),
    });
    const placedById = new Map(
      placedAt(plan).map(({ id, ...placed }) => [
        id,
        id === match.id ? { ...placed, pinned: true } : placed,
      ]),
    );
    const to = placedById.get(match.id)!;
    // Same-cell drop = no-op.
    if (match.liceId === liceId && sameInstant(match.scheduledAt, to.scheduledAt)) return;
    setMatches(matches.map((m) => ({ ...m, ...(placedById.get(m.id) ?? {}) })));
    // The dropped match and every neighbour the shift displaced are ONE
    // operation to the operator, so they are ONE save the server checks as a
    // whole: a refusal re-reads the server instead of leaving half the column
    // moved on screen and unmoved in the database.
    void commit(() =>
      savePlacements(plan.map((p) => ({ matchId: p.id, ...placedById.get(p.id)! }))),
    );
  }

  // Keyboard shortcuts: Ctrl+Z / Cmd+Z = undo; Ctrl+Shift+Z / Cmd+Shift+Z
  // (or Ctrl+Y) = redo. Skip when focused on an input so typing in the
  // unscheduled-search field isn't trapped.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      if (!mod || (key !== 'z' && key !== 'y')) return;
      // Also for a repeat: the browser would undo the last text typed on the page.
      e.preventDefault();
      // A key held down is one press: its repeats would undo twenty changes in a second.
      if (e.repeat) return;
      historyRef.current?.press(key === 'y' || e.shiftKey ? 'redo' : 'undo');
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  async function clearActiveDay() {
    if (!activeDay) return;
    const targets = clearableOnActiveDay;
    if (targets.length === 0) {
      setPendingClear(false);
      return;
    }
    setClearingDay(true);
    try {
      // One save for the whole day, however many bouts it holds.
      //
      // The local state is applied only AFTER the write is known to have
      // landed. This used to run the other way round: a 401 emptied the whole
      // day on screen while every match stayed scheduled in the database, on
      // the pad and on the public display, and the operator then re-scheduled
      // on top of rows that were never cleared.
      const ok = await commit(() => savePlacements(unschedulePlacements(targets.map((m) => m.id))));
      if (!ok) return;
      const targetIds = new Set(targets.map((m) => m.id));
      const updated = matches.map((m) =>
        targetIds.has(m.id) ? { ...m, liceId: null, scheduledAt: null } : m,
      );
      setMatches(updated);
    } finally {
      setClearingDay(false);
      setPendingClear(false);
    }
  }

  const unscheduled = useMemo(() => matches.filter((m) => !m.scheduledAt || !m.liceId), [matches]);

  // The page opened on a plan that is complete: the bouts take the room of the setup beside them, which was
  // a third of a laptop (UX U46). Decided at the first read. A bout taken off the board opens the
  // panel, for that is where it goes, and for good: placing the last bout never folds it under the hand.
  // The organiser's own choice wins, and stays.
  const [openedComplete, setOpenedComplete] = useState<boolean | null>(null);
  if (openedComplete === null && !loading) {
    setOpenedComplete(firstDraw && matches.length > 0 && unscheduled.length === 0);
  }
  if (openedComplete === true && unscheduled.length > 0) setOpenedComplete(false);
  const panelFolded = panelCollapsed ?? openedComplete === true;

  // Slice 4: group unscheduled pool matches so the operator can drag
  // a whole pool onto a cell instead of placing fights one by one.
  // Brackets are intentionally excluded — they need a different
  // grouping (by round) which is a separate sprint.
  const unscheduledPools = useMemo(() => unscheduledPoolsOf(unscheduled), [unscheduled]);

  // Set of match ids that belong to a fully-unscheduled pool; the
  // sidebar hides those individual chips (the pool block takes their
  // place). Once the operator places some of the pool's fights, the
  // remaining ones reappear as individual chips since the pool no
  // longer has all matches unscheduled.
  const matchIdsCoveredByPoolBlock = useMemo(() => {
    const ids = new Set<string>();
    // A pool only earns a block when ALL its matches are unscheduled —
    // otherwise the operator already started placing it manually and
    // we'd be hiding chips they want to keep dragging.
    for (const pool of unscheduledPools) {
      const totalForPool = matches.filter((m) => m.poolId === pool.poolId).length;
      if (totalForPool === pool.matchIds.length) {
        for (const id of pool.matchIds) ids.add(id);
      }
    }
    return ids;
  }, [unscheduledPools, matches]);

  // Same idea as pools, but for bracket matches grouped by phase round
  // (Play-ins / Round of 16 / Quarter-finals / …). The round is read
  // from each match's roundCode via parseBracketRound; the group key
  // includes the tournament name so two same-weapon tournaments don't
  // merge their rounds. Sorted by tournament then round order
  // (play-ins → final).
  const unscheduledBracketRounds = useMemo<UnscheduledBracketRound[]>(() => {
    const byRound = new Map<string, UnscheduledBracketRound>();
    for (const m of unscheduled) {
      if (!m.phaseType || m.phaseType === 'pool') continue;
      const round = parseBracketRound(m.roundCode);
      if (!round) continue;
      const key = `${m.tournamentName ?? ''}|${round.token}`;
      const existing = byRound.get(key);
      if (!existing) {
        byRound.set(key, {
          key,
          label: roundGroupName(round.token, t),
          order: round.order,
          tournamentName: m.tournamentName,
          matchIds: [m.id],
        });
      } else {
        existing.matchIds.push(m.id);
      }
    }
    return Array.from(byRound.values()).sort((a, b) => {
      const byName = `${a.tournamentName ?? ''}`.localeCompare(`${b.tournamentName ?? ''}`);
      return byName !== 0 ? byName : a.order - b.order;
    });
  }, [unscheduled, t]);

  // Match ids hidden behind a bracket-round block — a round only earns
  // a block when ALL its matches (across the whole schedule, by the
  // same key) are unscheduled, mirroring the pool rule so manual
  // placements fall back to individual chips.
  const matchIdsCoveredByBracketRoundBlock = useMemo(() => {
    const ids = new Set<string>();
    for (const round of unscheduledBracketRounds) {
      const totalForRound = matches.filter((m) => {
        if (!m.phaseType || m.phaseType === 'pool') return false;
        const r = parseBracketRound(m.roundCode);
        return r != null && `${m.tournamentName ?? ''}|${r.token}` === round.key;
      }).length;
      if (totalForRound === round.matchIds.length) {
        for (const id of round.matchIds) ids.add(id);
      }
    }
    return ids;
  }, [unscheduledBracketRounds, matches]);

  const tournamentColorByName = useMemo(() => {
    const map = new Map<string, string | null>();
    for (const m of matches) {
      if (m.tournamentName) map.set(m.tournamentName, m.tournamentColor);
    }
    return map;
  }, [matches]);

  // Drop a dragged block / unscheduled pool / round onto a lice in the block
  // view, from the row released over. Saved as one batch by handleGroupDrop.
  function handleBlockViewDrop(liceId: string, slot: number) {
    const payload = takeDrag();
    setDragOverLiceId(null);
    // A programme bar drag re-times the block (and cascades later blocks) —
    // the lice is irrelevant since these bars are full-width.
    if (payload?.kind === 'viewBreak') {
      void moveBlockTo(payload.id, snapSlot(slot));
      return;
    }
    const ids = draggedMatchIds(payload);
    if (ids.length === 0 || !activeDay) return;

    // Drop at the grid slot the operator released over (snapped to 15 min),
    // shifting any occupants.
    void handleGroupDrop(new Set(ids), liceId, snapSlot(slot) * SLOT_MINUTES);
  }

  /**
   * Drop onto the left panel: take one fight back off the board.
   *
   * Only a single fight comes off this way. Dropping a pool, a bracket round or
   * a programme bar here is a no-op — unscheduling a whole group has its own
   * affordance (the run header's inline ×).
   */
  function handleUnscheduleDrop(): void {
    const payload = takeDrag();
    if (payload?.kind !== 'match') return;
    const match = payload.match;
    if (match.liceId === null && match.scheduledAt === null) return;
    if (startedIds.has(match.id)) {
      saySomeStarted();
      return;
    }
    setMatches(
      matches.map((m) => (m.id === match.id ? { ...m, liceId: null, scheduledAt: null } : m)),
    );
    void commit(() => savePlacements(unschedulePlacements([match.id])));
  }

  // ── Live drift: how late/early each lice is running on the active day ──────
  const liceDrift = useMemo(
    () =>
      computeLiceDrift(
        scheduledOnActiveDay.map((m) => ({
          liceId: m.liceId,
          scheduledAt: m.scheduledAt,
          startedAt: m.startedAt,
          endedAt: m.endedAt,
          status: m.status,
          durationMinutes: m.durationMinutes,
          cardLabel: m.roundCode || m.matchNumberLabel,
        })),
        now.getTime(),
      ),
    [scheduledOnActiveDay, now],
  );

  // The whole-day version of the same idea. A day has no single measured drift
  // — `computeLiceDrift` reports one per piste — so the worst late piste seeds
  // the dialog and the operator can correct it.
  const dayDelaySeed = useMemo(
    () => suggestDayDelay(liceDrift, new Map(lices.map((l) => [l.id, l.name]))),
    [liceDrift, lices],
  );

  // The cut. Everything starting at or after this minute of the day moves, in
  // the EVENT zone — the clock the board and the endpoint both speak. Null when
  // the active day is not today, which is also when there is no drift to act on.
  const nowInEventZone = activeDay
    ? zonedDay(now.toISOString(), eventTz) === activeDay
      ? minutesIntoDayInZone(now.toISOString(), eventTz)
      : null
    : null;
  const delayFromTime = nowInEventZone === null ? null : minutesToHHMM(nowInEventZone);

  const dayDelayPreview = useMemo(
    () =>
      previewDayDelay({
        fromMin: nowInEventZone ?? 0,
        barStartMins: blocksOnActiveDay.map((b) => hhmmToMinutes(b.startTime)),
        fights: scheduledOnActiveDay.flatMap((m) =>
          m.scheduledAt
            ? [
                {
                  startMin: minutesIntoDayInZone(m.scheduledAt, eventTz) ?? 0,
                  status: m.status,
                },
              ]
            : [],
        ),
      }),
    [nowInEventZone, blocksOnActiveDay, scheduledOnActiveDay, eventTz],
  );

  // Push a lice's not-yet-started future matches by the drift, to re-align the
  // rest of the day after a delay. Optimistic, then one save.
  function shiftLiceRemaining(liceId: string, driftMin: number) {
    if (!driftMin || !activeDay) return;
    const future = matches.filter(
      (m) =>
        m.liceId === liceId &&
        m.scheduledAt &&
        m.status === 'scheduled' &&
        matchBelongsToDay(m.scheduledAt, activeDay, eventTz),
    );
    if (future.length === 0) return;
    const futureIds = new Set(future.map((f) => f.id));
    const shifted = (iso: string) =>
      new Date(new Date(iso).getTime() + driftMin * 60_000).toISOString();
    const updated = matches.map((m) =>
      futureIds.has(m.id) ? { ...m, scheduledAt: shifted(m.scheduledAt!) } : m,
    );
    setMatches(updated);
    void commit(() =>
      savePlacements(
        future.map((f) => ({ matchId: f.id, liceId, scheduledAt: shifted(f.scheduledAt!) })),
      ),
    ).then((saved) => {
      const piste = lices.find((l) => l.id === liceId)?.name ?? null;
      if (saved) setDelayDone({ minutes: driftMin, piste });
    });
  }

  // ── Block grid: edit popover + resize/edit commit handlers ────────────────
  //
  // Only the competition-run half of the popover state lives here. Its bar half
  // (`editingBreak`, `creatingBreak`, `blockEditBusy`) belongs to the writes that
  // set it — see ./useProgrammeBars.
  const [editingBlock, setEditingBlock] = useState<ScheduleBlock | null>(null);
  // The length the run window opened on, snapshotted beside the block it belongs
  // to. Reading it again at save time would compare the organiser's untouched
  // text against a value a re-read had changed underneath, and clear a length
  // nobody touched.
  const [openedBoutLength, setOpenedBoutLength] = useState<number | null>(null);
  // The start it opened on, for the same reason: a re-read can change the board's first hour, and
  // the start of the block it opened on would then read as another hour.
  const [openedStartHHMM, setOpenedStartHHMM] = useState('');

  // Optimistic apply + one save for a set of (id, lice, time) updates: a run resized
  // by hand, so its bouts are pinned.
  function applyMatchUpdates(updates: Array<{ id: string; liceId: string; scheduledAt: string }>) {
    if (updates.length === 0) return;
    const byId = new Map(updates.map((u) => [u.id, u]));
    const updated = matches.map((m) =>
      byId.has(m.id)
        ? {
            ...m,
            liceId: byId.get(m.id)!.liceId,
            scheduledAt: byId.get(m.id)!.scheduledAt,
            pinned: true,
          }
        : m,
    );
    setMatches(updated);
    void commit(() =>
      savePlacements(
        updates.map((u) => ({
          matchId: u.id,
          liceId: u.liceId,
          scheduledAt: u.scheduledAt,
          pinned: true,
        })),
      ),
    );
  }

  /** The bouts of a run that wait, and when the first of them starts. Says so and answers null when
   *  they have all started. */
  function waitingOf(block: ScheduleBlock) {
    const waiting = block.matches.filter((m) => !startedIds.has(m.id));
    const first = waiting.map((m) => m.startIso).sort()[0];
    if (first === undefined) {
      saySomeStarted();
      return null;
    }
    return { matches: waiting, startIso: first };
  }

  // Vertical resize / end edit: respace each lice's sub-run of the block across
  // [start, newEnd] so a multi-lice bracket keeps its parallel layout. An even
  // respace the operator asked for, so it stays on the rows they dragged to. The
  // bouts that have started stay: the others spread from the first that waits.
  function resizeBlockTimeTo(block: ScheduleBlock, newEndSlot: number) {
    if (!activeDay || !waitingOf(block)) return;
    if (block.matches.some((m) => startedIds.has(m.id))) {
      const minuteOf = (iso: string) => isoToAxisMinutesTz(iso, activeDay);
      applyMatchUpdates(
        placedAt(
          respaceWaiting({ matches: block.matches, startedIds, endSlot: newEndSlot, minuteOf }),
        ),
      );
      return;
    }
    const respaced = respaceBlockSlots({
      matches: block.matches,
      startSlot: isoToSlotTz(block.startIso, activeDay),
      endSlot: newEndSlot,
    });
    applyMatchUpdates(
      placedAt(
        respaced.map((a) => ({ id: a.id, liceId: a.liceId, atMinutes: a.slot * SLOT_MINUTES })),
      ),
    );
  }

  // Shift the whole block (every lice) so its first bout starts ON the row the
  // top edge was dropped at, every bout by the same exact minutes: a run laid
  // between rows keeps its spacing. A run that has begun is moved by the server, as
  // the run window's start moves it: around the bouts that have started.
  function retimeBlockStart(block: ScheduleBlock, newStartSlot: number) {
    if (!activeDay || !waitingOf(block)) return;
    if (block.matches.some((m) => startedIds.has(m.id))) {
      const startAt = axisMinutesToTimeTz(newStartSlot * SLOT_MINUTES, activeDay);
      const body = { matchIds: block.matches.map((m) => m.id), startAt };
      void commit(() => saveRunWindow(body)).then((ok) => {
        if (ok) void refetchScheduleAndBlocks();
      });
      return;
    }
    const minuteOf = (iso: string) => isoToAxisMinutesTz(iso, activeDay);
    const deltaMinutes = newStartSlot * SLOT_MINUTES - minuteOf(block.startIso);
    applyMatchUpdates(
      placedAt(retimeBlockMinutes({ matches: block.matches, deltaMinutes, minuteOf })),
    );
  }

  // Horizontal resize / lice-span edit. A pool (single lice) relocates via the
  // group-drop placer (shifts occupants). A bracket re-fan across lices is
  // branch-aware and needs the backend — wired in Phase 3 (S12).
  // POST a group (pool or bracket sub-tree) to the branch-aware schedule-group
  // endpoint, laid from `startTime`. Returns ok; the caller refetches.
  async function postScheduleGroup(
    matchIds: string[],
    liceIds: string[],
    startTime: string,
    mode: 'pool' | 'bracket-branch',
    by: 'hand' | 'myclash',
    inGesture: InGesture,
  ): Promise<boolean> {
    if (!activeDay || matchIds.length === 0 || liceIds.length === 0) return false;
    const ended = onWrite();
    try {
      // Same reason as `addLice`: this keeps the server's own reason in the
      // group-schedule banner, because a partial re-fan needs it. Tracked so
      // realtime does not land mid-cascade.
      await track(() =>
        mutateSchedule(inGesture(`${apiUrl}/api/v1/events/${eventId}/programme/schedule-group`), {
          method: 'POST',
          body: { matchIds, liceIds, startTime, mode, ...(by === 'hand' ? { pinned: true } : {}) },
        }),
      );
      ended(true);
      return true;
    } catch (err) {
      ended(false);
      // Keep the server's own reason. This endpoint can commit part of a re-fan
      // and still fail, so "could not re-fan" on its own leaves the operator
      // with nothing to act on.
      const reason = describeSaveError(err);
      setGroupRefusal(reason === null ? null : { reason, day: refusedDayOf(err) });
      return false;
    }
  }

  /** Resolves false when the move was refused. */
  async function changeBlockLices(
    block: ScheduleBlock,
    newLiceIds: string[],
    inGesture = asItIs,
  ): Promise<boolean> {
    if (!activeDay) return false;
    // Server re-fan or client relocate — decided in ./block-run-plans.
    const change = blockLiceChange(block, newLiceIds);
    if (!change) return true;
    const waiting = waitingOf(block);
    if (!waiting) return false;
    // Either way the run keeps its exact start: its row would move a 10:43 run
    // to 10:40.
    if (change.mode === 'refan') {
      const refanned = await postScheduleGroup(
        change.matchIds,
        change.liceIds,
        waiting.startIso,
        'bracket-branch',
        'hand',
        inGesture,
      );
      // `postScheduleGroup` has already surfaced the server's own reason for a
      // refusal, and the board re-reads either way because a failed re-fan may
      // still have moved rows.
      await refetchScheduleAndBlocks();
      return refanned;
    }
    // Back on the piste of its started bouts, the run's top is theirs (`waitingRunDropAt`).
    const startedThere = block.matches.some(
      (m) => startedIds.has(m.id) && m.liceId === change.liceId,
    );
    const topIso = startedThere ? block.startIso : waiting.startIso;
    const startMinutes = isoToAxisMinutesTz(topIso, activeDay);
    const ids = new Set(change.matchIds);
    return handleGroupDrop(ids, change.liceId, startMinutes, true, inGesture);
  }

  /** The start the run window shows: the run's slot on the axis, as HH:MM. */
  function runStartHHMM(block: ScheduleBlock): string {
    return slotToHHMM(isoToSlotTz(block.startIso, activeDay), gridStartHour);
  }

  /** The typed length a run window opens on — see `sharedBoutLength`. */
  function runBoutLength(block: ScheduleBlock): number | null {
    // Of the bouts a save changes: one that has started keeps its own length.
    const waiting = block.matches.filter((m) => !startedIds.has(m.id));
    return sharedBoutLength(
      (waiting.length > 0 ? waiting : block.matches).map((m) => m.id),
      matches,
    );
  }

  /** Open a run's window on the board as it reads now. */
  function openRunWindow(block: ScheduleBlock): void {
    setOpenedBoutLength(runBoutLength(block));
    setOpenedStartHHMM(runStartHHMM(block));
    setEditingBlock(block);
  }

  /** The run window from the Detailed view: that of the block the strip's bouts are in. */
  function openRunOf(group: HeaderRunGroup): void {
    const block = dayBlocks.find((b) => b.matches.some((m) => group.matchIds.includes(m.id)));
    if (block) openRunWindow(block);
  }

  /**
   * The run window's save (ADR-018).
   *
   * An unreadable start is refused before anything moves. Then the Lice change,
   * awaited: it may re-fan the run, and the run's new start and length must apply
   * to where its bouts sit afterwards. Then ONE `schedule/run` save, when the
   * start or the length changed: it sends ids, so the server lays the run from
   * the rows it reads itself, never from this board's copy. No optimistic update
   * — the server owns the layout and the lengths — and the board re-reads.
   *
   * Races: a realtime re-read landing mid-save is held off by `commit`, which
   * tracks the write. Two organisers saving the same run at once is not guarded
   * (a placement is checked, then written, with no transaction).
   *
   * MUST stay above `savePopover`: see `handleDrop` on the React Compiler.
   */
  async function saveRunEdit(block: ScheduleBlock, draft: BlockEditDraft): Promise<boolean> {
    if (!activeDay) return false;
    const run = runAsItStands(block, matches, (iso) => matchBelongsToDay(iso, activeDay, eventTz));
    if (!run) {
      setSaveError(t('organizer.schedulePage.editPopover.runGone'));
      return false;
    }
    const plan = planRunWindowSave({
      runMatchIds: run.matches.map((m) => m.id),
      runStartIso: run.startIso,
      shownStartHHMM: openedStartHHMM,
      startHHMM: draft.startHHMM,
      openedBoutLength,
      boutLengthMinutes: draft.boutLengthMinutes,
      day: activeDay,
      tz: eventTz,
    });
    if (plan.kind === 'unreadable-start') {
      setSaveError(t('organizer.schedulePage.editPopover.startUnreadable'));
      return false;
    }
    // Another piste and another start are two saves of one gesture: one Undo takes both back.
    // And a Ctrl+Z waits for the second: between the two it would take back half of the gesture.
    const inGesture = oneGesture();
    const ended = onWrite();
    let landed = true;
    if (liceSelectionChanged(block.liceIds, draft.liceIds)) {
      landed = await changeBlockLices(run, draft.liceIds, inGesture);
    }
    const retimed = landed && plan.kind !== 'nothing';
    if (retimed) landed = await commit(() => saveRunWindow(plan.body, inGesture));
    ended(landed);
    if (retimed && landed) await refetchScheduleAndBlocks();
    return landed;
  }

  async function savePopover(draft: BlockEditDraft): Promise<boolean> {
    if (editingBreak) return saveBreakEdit(editingBreak, draft);
    if (!editingBlock) return false;
    // The popover shows no end field for a run, so only the start, the length
    // and the lice selection can have moved. `draft.endHHMM` is ignored.
    const saved = await saveRunEdit(editingBlock, draft);
    if (saved) setEditingBlock(null);
    return saved;
  }

  /** Beside the reason of the last one refused, when it gave one. */
  function saySomeGroupsRefused(): void {
    const some = t('admin.common.someGroupsNotScheduled');
    setGroupRefusal((was) =>
      was ? { ...was, reason: `${some} ${was.reason}` } : { reason: some, day: null },
    );
  }

  /**
   * Lays each of these groups, one request after the other. They are one gesture: one Undo, and a Ctrl+Z
   * waits for the last of them. False when one was refused.
   */
  async function postGroups(
    groups: ReadonlyArray<{
      matchIds: string[];
      liceIds: string[];
      startTime: string;
      mode: 'pool' | 'bracket-branch';
    }>,
  ): Promise<boolean> {
    const inGesture = oneGesture();
    const ended = onWrite();
    let okAll = true;
    for (const { matchIds, liceIds, startTime, mode } of groups) {
      const ok = await postScheduleGroup(matchIds, liceIds, startTime, mode, 'myclash', inGesture);
      okAll = ok && okAll;
    }
    ended(okAll);
    return okAll;
  }

  // Batch-schedule every ticked group via the branch-aware endpoint: each pool
  // onto the least-loaded lice, each bracket round branch-aware across all
  // lices. Overlap-free (the endpoint appends after occupants); one refetch.
  const [placingSelected, setPlacingSelected] = useState(false);
  /** Axis space, not instant space — see `batchStart`. */
  function batchStartSlot(): number {
    const bars = programmeBlocks.filter((b) => b.dayIndex === activeDayIndex);
    return hhmmToSlot(batchStart(openHours, bars), gridStartHour);
  }
  async function scheduleSelected() {
    if (!activeDay) return;
    const pools = unscheduledPools.filter(
      (p) =>
        tickedKeys.has(`pool:${p.poolId}`) &&
        p.matchIds.every((id) => matchIdsCoveredByPoolBlock.has(id)),
    );
    const brackets = unscheduledBracketRounds.filter((r) => tickedKeys.has(`round:${r.key}`));
    if (pools.length === 0 && brackets.length === 0) {
      setTickedKeys(new Set());
      return;
    }
    setGroupRefusal(null);
    const dayStartSlot = batchStartSlot();
    const lastEnd = (liceId: string) => {
      const onLice = scheduledOnActiveDay.filter((m) => m.liceId === liceId && m.scheduledAt);
      if (onLice.length === 0) return dayStartSlot;
      return Math.max(
        ...onLice.map(
          (m) => isoToSlotTz(m.scheduledAt!, activeDay) + matchSlotSpan(m.durationMinutes),
        ),
      );
    };
    const loads = lices.map((l) => ({ liceId: l.id, lastEndSlot: lastEnd(l.id) }));
    const placements = distributeGroups({
      groups: pools.map((p) => ({ key: p.poolId, spanSlots: slotsOfBouts(p.matchIds, matches) })),
      loads,
      dayStartSlot,
    });
    const dayStart = slotToTimeTz(dayStartSlot, activeDay);
    const okAll = await postGroups([
      ...placements.flatMap((pl) => {
        const pool = pools.find((p) => p.poolId === pl.key);
        const startTime = slotToTimeTz(pl.startSlot, activeDay);
        return pool
          ? { matchIds: pool.matchIds, liceIds: [pl.liceId], startTime, mode: 'pool' as const }
          : [];
      }),
      ...brackets.map((r) => ({
        matchIds: r.matchIds,
        liceIds: lices.map((l) => l.id),
        startTime: dayStart,
        mode: 'bracket-branch' as const,
      })),
    ]);
    if (!okAll) saySomeGroupsRefused();
    await refetchScheduleAndBlocks();
    setTickedKeys(new Set());
  }

  // ── Export CSV + Print (client-side, from loaded matches) ─────────────────
  const liceNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const l of lices) map.set(l.id, l.name);
    return map;
  }, [lices]);

  /** What the file and the sheet hold: every day, and no bout without a place. '' when all is in. */
  function whatTheyLeaveOut(): string {
    return [
      days.length > 1 && t('organizer.schedulePage.grid.exportEveryDay', { days: days.length }),
      unscheduled.length > 0 &&
        t('organizer.schedulePage.grid.exportLeftOut', { count: unscheduled.length }),
    ]
      .filter(Boolean)
      .join(' ');
  }

  function exportCsv(format: CsvFormat) {
    // The state cell in the reader's words (X1), as the board says it.
    const worded = matches.map((match) => ({
      ...match,
      status: statusLabel('match', match.status, t),
    }));
    const csv = scheduleToCsv(
      worded,
      liceNameById,
      eventTz,
      {
        day: t('organizer.schedulePage.grid.printColDay'),
        lice: t('organizer.schedulePage.grid.printColLice'),
        start: t('organizer.schedulePage.grid.printColStart'),
        round: t('organizer.schedulePage.grid.printColRound'),
        tournament: t('organizer.schedulePage.grid.printColTournament'),
        group: t('organizer.schedulePage.grid.printColGroup'),
        red: t('organizer.schedulePage.grid.printColRed'),
        blue: t('organizer.schedulePage.grid.printColBlue'),
        status: t('organizer.schedulePage.grid.printColStatus'),
        roundName: (token) => roundGroupName(token, t),
      },
      format,
    );
    downloadCsv(`schedule-${eventId}.csv`, csv);
    const note = whatTheyLeaveOut();
    if (note) toast.info(note);
  }

  function printSchedule() {
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    // Both columns speak the EVENT's clock, and this sheet is the reason it
    // matters more here than anywhere else on the page: it gets printed and
    // carried to a piste. The day was `slice(0, 10)` (the UTC day) and the time
    // was an `Intl` call with no `timeZone` (the VIEWER's zone) — so an
    // organiser printing from a laptop abroad handed the crew a sheet with the
    // wrong times on it, and nothing on the paper said so. `hhmmInZone` is the
    // one owner of a schedule clock time; a second `Intl` call here is how this
    // drifted from the banner, which had the same bug and was fixed alone.
    const rows = matches
      .filter((m) => m.scheduledAt && m.liceId)
      .map((m) => ({
        day: zonedDay(m.scheduledAt!, eventTz) ?? '',
        lice: liceNameById.get(m.liceId!) ?? m.liceId!,
        startIso: m.scheduledAt!,
        cells: [
          zonedDay(m.scheduledAt!, eventTz) ?? '',
          liceNameById.get(m.liceId!) ?? m.liceId!,
          hhmmInZone(m.scheduledAt!, eventTz),
          m.roundCode || m.matchNumberLabel,
          m.tournamentName ?? '',
          t('organizer.schedulePage.grid.versus', {
            a: m.redFighterName ?? t('common.toBeDecided'),
            b: m.blueFighterName ?? t('common.toBeDecided'),
          }),
        ],
      }))
      .sort(
        (a, b) =>
          a.day.localeCompare(b.day) ||
          a.lice.localeCompare(b.lice, undefined, { numeric: true }) ||
          a.startIso.localeCompare(b.startIso),
      );
    const body = rows
      .map((r) => `<tr>${r.cells.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`)
      .join('');
    const printTitle = esc(t('organizer.schedulePage.grid.printTitle'));
    const headers = [
      t('organizer.schedulePage.grid.printColDay'),
      t('organizer.schedulePage.grid.printColLice'),
      t('organizer.schedulePage.grid.printColStart'),
      t('organizer.schedulePage.grid.printColRound'),
      t('organizer.schedulePage.grid.printColTournament'),
      t('organizer.schedulePage.grid.printColMatch'),
    ]
      .map((h) => `<th>${esc(h)}</th>`)
      .join('');
    openPrintWindow(
      `<!doctype html><html><head><title>${printTitle}</title><style>` +
        `body{font-family:system-ui,sans-serif;padding:24px;color:#111}` +
        `h1{font-size:18px}table{border-collapse:collapse;width:100%;font-size:12px}` +
        `th,td{border:1px solid #ccc;padding:4px 8px;text-align:left}th{background:#f3f4f6}` +
        `</style></head><body><h1>${printTitle}</h1><p>${esc(whatTheyLeaveOut())}</p><table><thead><tr>` +
        headers +
        `</tr></thead><tbody>${body}</tbody></table></body></html>`,
      () => toast.error(t('organizer.printWindow.popupBlocked')),
    );
  }

  // Per-run grid headers: pools AND bracket rounds group into contiguous
  // same-key runs per lice (computeHeaderRuns). Separating a match — another
  // lice, a gap of a row or more that is not the Pool's rest, or a different
  // match wedged in — splits the run, so each cluster keeps its own header,
  // and the header's drag / clear scopes to just that cluster's matches.
  const headerRunsOnActiveDay = useMemo<HeaderRunGroup[]>(() => {
    if (!activeDay) return [];
    const items: HeaderRunItem[] = [];
    const metaById = new Map<string, ScheduleMatch>();
    for (const m of scheduledOnActiveDay) {
      // visibleLices, so run headers sit in the columns the body actually uses.
      const liceIndex = visibleLices.findIndex((l) => l.id === m.liceId);
      if (liceIndex === -1) continue;
      // Pool matches key by pool; bracket matches key by tournament +
      // phase round (the same key the sidebar round blocks use). Other
      // matches get no header.
      let key: string | null = null;
      if (m.poolId && m.poolName) {
        key = `pool:${m.poolId}`;
      } else if (m.phaseType && m.phaseType !== 'pool') {
        const round = parseBracketRound(m.roundCode);
        if (round) key = `round:${m.tournamentName ?? ''}|${round.token}`;
      }
      if (!key) continue;
      metaById.set(m.id, m);
      items.push({
        id: m.id,
        key,
        liceIndex,
        slot: isoToSlotTz(m.scheduledAt!, activeDay),
        span: matchSlotSpan(m.durationMinutes),
        atMinutes: isoToAxisMinutesTz(m.scheduledAt!, activeDay),
        lengthMinutes: m.durationMinutes,
        restMinutes: m.poolRestMinutes ?? 0,
      });
    }
    return computeHeaderRuns(items).map((run) => {
      const first = metaById.get(run.matchIds[0]!)!;
      const round = parseBracketRound(first.roundCode);
      const label = first.poolName
        ? poolWithRound(first.poolName, first.poolRound, t, first.poolTier)
        : round
          ? roundGroupName(round.token, t)
          : '';
      return {
        key: `${run.key}@${run.liceIndex}:${run.startSlot}`,
        label,
        tournamentName: first.tournamentName,
        tournamentColor: first.tournamentColor,
        startSlot: run.startSlot,
        endSlot: run.endSlot,
        liceIndex: run.liceIndex,
        matchCount: run.matchIds.length,
        matchIds: run.matchIds,
        rests: run.rests,
      };
    });
  }, [scheduledOnActiveDay, visibleLices, activeDay, isoToSlotTz, isoToAxisMinutesTz, t]);

  // Reserve-space layout: distinct slots where a run header begins. Every
  // content item at/after such a slot shifts down POOL_HEADER_SPAN rows per
  // header above it, so the header sits in its own band instead of covering
  // the run's first matches. `rowFor(slot)` maps a content slot to its
  // display grid row (slot + 3 base: venue band + lice header + 1-based).
  const poolHeaderStartSlots = useMemo(
    () => headerRunsOnActiveDay.map((g) => g.startSlot),
    [headerRunsOnActiveDay],
  );
  const rowFor = (slot: number): number =>
    slot + 3 + rowShiftForSlot(slot, poolHeaderStartSlots, POOL_HEADER_SPAN);

  const [pendingRunClear, setPendingRunClear] = useState<RunToClear | null>(null);
  const [clearingRun, setClearingRun] = useState(false);
  const pendingRunCount = (pendingRunClear?.matchIds ?? []).filter(
    (id) => !startedIds.has(id),
  ).length;

  /** Asks before it clears a run, unless all of it has started: then there is nothing to clear. */
  function askToClearRun(group: HeaderRunGroup): void {
    if (group.matchIds.every((id) => startedIds.has(id))) saySomeStarted();
    else setPendingRunClear(group);
  }

  /** The × of a run on the Blocks view: the same question as its header's on the Detailed one (UX U32). */
  function unscheduleRunBlock(block: ScheduleBlock): void {
    // Whether this × unschedules at all is decided in ./block-run-plans.
    const matchIds = runToUnschedule({ block, matches });
    if (matchIds) setPendingRunClear({ ...block, matchIds });
    else if (block.matches.some((m) => startedIds.has(m.id))) saySomeStarted();
  }

  /** Unschedule one run's matches (the ✕ of its header). The board's
   *  batch save rather than the pool-day DELETE endpoint so it works for any
   *  run subset — a separated pool cluster or a bracket round alike. */
  async function clearRun(group: RunToClear) {
    const waitingIds = group.matchIds.filter((id) => !startedIds.has(id));
    setClearingRun(true);
    try {
      const ids = new Set(waitingIds);
      const updated = matches.map((m) =>
        ids.has(m.id) ? { ...m, liceId: null, scheduledAt: null } : m,
      );
      setMatches(updated);
      await commit(() => savePlacements(unschedulePlacements(waitingIds)));
    } finally {
      setClearingRun(false);
      setPendingRunClear(null);
    }
  }

  // Admin / break / workshop bars for the block grid (competition excluded —
  // those render as the pool/round blocks).
  const bgvBreaks = useMemo<BgvBreak[]>(
    () =>
      blocksOnActiveDay
        .filter((b) => b.blockType !== 'competition')
        .map((b) => ({
          id: b.id,
          startSlot: b.startSlot,
          span: b.span,
          label: b.label,
          storedLabel: b.storedLabel ?? null,
          startTime: b.startTime,
          endTime: b.endTime,
          kind: b.blockType,
          colorHex: b.colorHex ?? null,
        })),
    [blocksOnActiveDay],
  );

  // S7b: conflict (fighter double-booked) + overlap (two blocks share a lice &
  // time) detection, surfaced as tints on the block grid + banners.
  /**
   * Which cards the fighter banner is talking about.
   *
   * By id, not by label. This used to collect `matchNumberLabel` strings and
   * then tint every match on the day whose label matched — but that label is a
   * bare sequence number for a bracket bout and is not unique across
   * tournaments, so a conflict between two fights called "2" tinted every "2"
   * on the board. It can also be empty string, which matched every unlabelled
   * card at once. The conflict now carries the ids it means: two bouts, or a
   * person's own bouts in two blocks.
   *
   * No day filter is needed: the views only look up their own day's matches, so
   * an id from another day is never asked about.
   */
  const conflictMatchIds = useMemo(() => {
    if (conflicts.length === 0) return EMPTY_STRING_SET;
    return new Set(conflicts.flatMap((c) => c.matchIds));
  }, [conflicts]);
  /**
   * Lices running more than one bout at once, named.
   *
   * Two passes over disjoint sets. The active day's stacks are listed in full;
   * the rest of the event is counted, so a strip double-booked on day 2 is not
   * invisible to somebody looking at day 1. A safety advisory that only speaks
   * about the day you happen to be on is the kind of silence this replaced.
   */
  // Threaded in rather than resolved inside the pure module, the way
  // `unknownFighterLabel` is: the i18n lint cannot reach a non-JSX file, and a
  // module that carried its own English would go untranslated in silence.
  const unknownLiceLabel = t('organizer.schedulePage.grid.unknownLice');
  const liceStacks = useMemo(
    () => detectLiceStacks(scheduledOnActiveDay, eventTz, liceNameById, unknownLiceLabel),
    [scheduledOnActiveDay, eventTz, liceNameById, unknownLiceLabel],
  );
  const otherDayStackCount = useMemo(
    () =>
      detectLiceStacks(
        matches.filter(
          (m) => m.scheduledAt && m.liceId && !matchBelongsToDay(m.scheduledAt, activeDay, eventTz),
        ),
        eventTz,
        liceNameById,
        unknownLiceLabel,
      ).length,
    [matches, activeDay, eventTz, liceNameById, unknownLiceLabel],
  );
  /**
   * Fights sitting inside a break or admin bar. Warned, never blocked — see
   * `bar-collisions.ts`. Neither view checked this before: the Blocks view
   * tinted its drag ghost red and then dropped the fight anyway, and the
   * Detailed view never looked at all.
   */
  const barCollisions = useMemo(() => {
    const bars = bgvBreaks.map((b) => ({
      id: b.id,
      label: b.label,
      startSlot: b.startSlot,
      span: b.span,
    }));
    const placed = scheduledOnActiveDay
      .filter((m) => m.scheduledAt)
      .map((m) => ({
        id: m.id,
        cardLabel: m.roundCode || m.matchNumberLabel,
        startSlot: isoToSlotTz(m.scheduledAt!, activeDay),
        span: barWarningSlotSpan(m.durationMinutes),
      }));
    return detectBarCollisions(placed, bars);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- isoToSlotTz is a stable pure helper; excluded intentionally
  }, [bgvBreaks, scheduledOnActiveDay, activeDay]);
  /**
   * Which blocks to tint amber — derived from the same stacks the banner names,
   * so the tint and the banner cannot disagree. It used to come from a separate
   * block-level comparison, which is how a banner that missed real clashes came
   * to sit beside a tint that invented them. A pool stacked on itself now tints,
   * which the block comparison could never see.
   */
  const overlapBlockKeys = useMemo(() => {
    if (liceStacks.length === 0) return EMPTY_STRING_SET;
    const stacked = new Set(liceStacks.flatMap((s) => s.matchIds));
    const keys = new Set<string>();
    for (const b of dayBlocks) {
      if (b.matches.some((m) => stacked.has(m.id))) keys.add(b.key);
    }
    return keys;
  }, [liceStacks, dayBlocks]);

  // Slice 4: slot index for "now" on the active day. Null when the
  // active day isn't today, when the current time is before the grid
  // start, or when it's past the grid end — caller renders nothing in
  // those cases.
  //
  /** The button of a refusal banner: none without the sheet it changes, or on an archived Event. */
  const wayOut = (day: DayToExtend | null) => {
    const date = day && day.dayIndex !== activeDayIndex ? days[day.dayIndex] : undefined;
    return {
      day: hoursSheet && !readOnly ? day : null,
      dayName: date ? formatDayLabel(date, localeToBcp47(locale)) : null,
      onExtend: (longer: DayToExtend) => onExtendDay(longer, days.length === 1),
    };
  };

  // Not memoized: `nowSlotForDay` is a cheap pure call, and wrapping it made
  // the React Compiler bail out of optimizing the whole component because it
  // could not preserve a manual memo that depends on `gridEndSlot`.
  const nowSlotRaw = activeDay
    ? nowSlotForDay(now.toISOString(), activeDay, eventTz, gridStartHour)
    : null;
  // Gated on the DYNAMIC end, not the 20:00 default. An event running finals to
  // 21:30 has an axis reaching 22:00, and the red "now" marker used to vanish
  // at 20:00 from a board that visibly still had two hours of programme on it —
  // exactly when the drift it measures is largest.
  const nowSlot = nowSlotRaw !== null && nowSlotRaw < gridEndSlot ? nowSlotRaw : null;

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16">
        <span className="w-8 h-8 border-2 border-border border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }
  // An empty board says "no pistes" and "all matches placed": it is not drawn before it was read.
  if (bootError) {
    return (
      <ReadFailed
        message={`${t('organizer.schedulePage.grid.loadFailedPrefix')} ${bootError}`}
        onRetry={bootAgain}
      />
    );
  }

  return (
    <div className="w-full">
      {/* Day tabs — one per event day. Even on a single-day event we render
          a non-clickable label so the operator always sees which day the
          grid is showing. Multi-day events get a clickable pill per day
          that switches activeDay. */}
      {days.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-2">
            {days.map((day, idx) => {
              const active = day === activeDay;
              const single = days.length === 1;
              return (
                <button
                  key={day}
                  type="button"
                  onClick={() => setActiveDay(day)}
                  disabled={single}
                  className={[
                    'rounded-full border px-4 py-1.5 text-xs font-semibold transition-colors',
                    active
                      ? 'border-accent bg-accent text-accent-foreground'
                      : 'border-border bg-surface text-foreground-secondary hover:border-muted',
                    single ? 'cursor-default' : '',
                  ].join(' ')}
                >
                  {single
                    ? formatDayLabel(day, localeToBcp47(locale))
                    : t('organizer.schedulePage.grid.dayTab', {
                        n: idx + 1,
                        date: formatDayLabel(day, localeToBcp47(locale)),
                      })}
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-2">
            <UndoButtons history={history} bouts={matches} />
            {/* Whole-day running-late. Only offered when a piste on the active
                day is measurably behind AND that day is today — a delay is a
                thing you apply while it is happening, and `delayFromTime` is
                null on any other day. */}
            {dayDelaySeed && delayFromTime ? (
              <button
                type="button"
                data-testid="running-late-open"
                onClick={() => setPendingDelay(true)}
                disabled={readOnly}
                title={t('organizer.schedulePage.grid.runningLateTitle')}
                className="rounded-md border border-danger/30 px-3 py-1.5 text-xs font-semibold text-danger hover:bg-danger/10"
              >
                {t('organizer.schedulePage.grid.runningLateButton', { min: dayDelaySeed.deltaMin })}
              </button>
            ) : null}
            {/* Slice C: spawn a new lice. Toggles an inline form below
                the toolbar; submit POSTs to /events/:id/lices and the
                new column appears in the grid live. */}
            <button
              type="button"
              onClick={() => setShowAddLice((v) => !v)}
              disabled={readOnly}
              title={readOnly ? t('organizer.deletionRequest.archivedReadOnly') : undefined}
              className="rounded-md border border-dashed border-border px-3 py-1.5 text-xs font-semibold text-foreground-secondary hover:border-muted hover:bg-background"
            >
              {t('organizer.schedulePage.grid.addLice')}
            </button>
            {/* Clear active day — Slice 3. Last and apart (UX U48): it empties the day, and it stood
                beside Undo. Disables when the active day has
                nothing to clear, opens a confirm modal otherwise. */}
            <button
              type="button"
              onClick={() => setPendingClear(true)}
              disabled={clearingDay || clearableOnActiveDay.length === 0 || readOnly}
              className="ml-6 rounded-md border border-danger/30 px-3 py-1.5 text-xs font-semibold text-danger hover:bg-danger/10 disabled:opacity-50 disabled:hover:bg-transparent"
            >
              {t('organizer.schedulePage.grid.clearDayButton', {
                count: clearableOnActiveDay.length,
              })}
            </button>
          </div>
        </div>
      )}

      {showAddLice && (
        <div className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-background px-3 py-2 text-xs">
          <label className="flex items-center gap-1.5">
            <span className="text-foreground-secondary">
              {t('organizer.schedulePage.editPopover.nameLabel')}
            </span>
            <input
              type="text"
              value={newLiceName}
              onChange={(e) => setNewLiceName(e.target.value)}
              // Enter adds the piste, as Add does, and not twice while one is out (O25).
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return;
                e.preventDefault();
                if (!addLiceBusy) void addLice();
              }}
              placeholder={t('organizer.schedulePage.grid.newLicePlaceholder')}
              maxLength={50}
              className="rounded-md border border-border px-2 py-1 text-xs"
              // eslint-disable-next-line jsx-a11y/no-autofocus -- intentional focus on the inline new-lice name field
              autoFocus
            />
          </label>
          <label className="flex items-center gap-1.5">
            <span className="text-foreground-secondary">
              {t('organizer.schedulePage.editPopover.colorLabel')}
            </span>
            <input
              type="color"
              value={newLiceColor}
              onChange={(e) => setNewLiceColor(e.target.value)}
              className="h-7 w-10 cursor-pointer rounded border border-border"
            />
          </label>
          <button
            type="button"
            onClick={() => void addLice()}
            disabled={addLiceBusy || !newLiceName.trim()}
            className="rounded-md bg-strong px-3 py-1 text-xs font-semibold text-strong-foreground hover:bg-strong-hover disabled:opacity-50"
          >
            {addLiceBusy
              ? t('organizer.schedulePage.grid.adding')
              : t('organizer.schedulePage.grid.add')}
          </button>
          <button
            type="button"
            onClick={() => {
              setShowAddLice(false);
              setNewLiceName('');
              setAddLiceError(null);
            }}
            className="rounded-md border border-border px-3 py-1 text-xs font-semibold text-foreground-secondary hover:bg-border"
          >
            {t('organizer.schedulePage.editPopover.cancel')}
          </button>
          {addLiceError && <span className="text-danger">{addLiceError}</span>}
        </div>
      )}

      {fetchError && (
        <div
          role="alert"
          className="bg-danger/10 border border-danger/30 rounded-xl px-4 py-3 mb-4 text-sm flex items-start gap-3"
        >
          <span className="font-bold text-danger">
            {t('organizer.schedulePage.grid.loadFailedPrefix')}
          </span>
          <span className="text-danger">{fetchError}</span>
          <button
            type="button"
            onClick={() => setFetchError(null)}
            className="ml-auto text-danger hover:text-danger-hover font-bold"
          >
            ✕
          </button>
        </div>
      )}

      {/* While a window is open it says why itself; the banner waits for it to close. */}
      {saveError && !editingBlock && !editingBreak && !creatingBreak && (
        <RefusalBanner
          key={saveError}
          prefix={t('organizer.schedulePage.grid.saveFailedPrefix')}
          reason={saveError}
          onDismiss={() => setSaveError(null)}
          {...wayOut(refusedDay)}
        />
      )}

      {groupRefusal && (
        <RefusalBanner
          key={groupRefusal.reason}
          prefix={t('organizer.schedulePage.grid.groupScheduleFailedPrefix')}
          reason={groupRefusal.reason}
          onDismiss={() => setGroupRefusal(null)}
          {...wayOut(groupRefusal.day)}
        />
      )}

      {delayDone && (
        <DelayMessage
          done={delayDone}
          slug={slug}
          eventId={eventId}
          onDismiss={() => setDelayDone(null)}
        />
      )}

      <PersonConflictBanner
        conflicts={conflicts}
        unavailable={personCheckUnavailable}
        dayOf={(conflict) => {
          const at = matches.find((m) => m.id === conflict.matchIds[0])?.scheduledAt;
          const day = at && days.length > 1 ? zonedDay(at, eventTz) : null;
          return day && formatDayLabel(day, localeToBcp47(locale));
        }}
      />

      {/* Referees, below the fighter banner: the same question about a
          different body. Two labelled groups — see ./RefereeConflictBanner. */}
      <RefereeConflictBanner
        live={refereeConflicts}
        liveUnavailable={refereeConflictsUnavailable}
        crew={refereeCrewConflicts}
        eventTz={eventTz}
      />

      {barCollisions.length > 0 && (
        <div className="bg-warning/10 border border-warning/30 rounded-xl px-4 py-2 mb-4 text-sm">
          <p className="font-semibold text-warning">
            {barCollisions.length === 1
              ? t('organizer.schedulePage.grid.barCollisionSingular', {
                  count: barCollisions.length,
                })
              : t('organizer.schedulePage.grid.barCollisionPlural', {
                  count: barCollisions.length,
                })}
          </p>
          <ul className="mt-1 space-y-0.5 text-xs text-foreground-secondary">
            {barCollisions.slice(0, 6).map((c) => (
              <li key={`${c.matchId}-${c.barId}`}>
                {t('organizer.schedulePage.grid.barCollisionLine', {
                  match: c.matchLabel,
                  bar: c.barLabel,
                })}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Amber, not red: the server allows these on purpose. `setPoolLice` and
          the per-fight piste picker move a bout between strips without touching
          its clock, because "assign pistes for staffing, fix the times after"
          is a real two-step workflow. So this is an advisory, and it has to
          NAME the clash — the count it replaced told the operator a number and
          left them to find the strip themselves. */}
      {(liceStacks.length > 0 || otherDayStackCount > 0) && (
        <div className="bg-warning/10 border border-warning/30 rounded-xl px-4 py-3 mb-4 text-sm">
          <p className="font-semibold text-warning">
            {liceStacks.length === 1
              ? t('organizer.schedulePage.grid.liceStackCountSingular', {
                  count: liceStacks.length,
                })
              : t('organizer.schedulePage.grid.liceStackCountPlural', {
                  count: liceStacks.length,
                })}
          </p>
          <ul className="mt-1 space-y-0.5 text-xs text-foreground-secondary">
            {liceStacks.slice(0, 8).map((s) => (
              <li key={`${s.liceId}-${s.time}-${s.matchIds[0]}`}>
                {t('organizer.schedulePage.grid.liceStackLine', {
                  lice: s.liceName,
                  time: s.time,
                  count: s.matchIds.length,
                  matches:
                    s.matchLabels.length > 3
                      ? `${s.matchLabels.slice(0, 3).join(', ')} ${t(
                          'organizer.schedulePage.grid.liceStackLabelsMore',
                          { count: s.matchLabels.length - 3 },
                        )}`
                      : s.matchLabels.join(', '),
                })}
              </li>
            ))}
            {liceStacks.length > 8 && (
              <li>
                {t('organizer.schedulePage.grid.liceStackRowsMore', {
                  count: liceStacks.length - 8,
                })}
              </li>
            )}
            {otherDayStackCount > 0 && (
              <li>
                {t('organizer.schedulePage.grid.liceStackOtherDays', {
                  count: otherDayStackCount,
                })}
              </li>
            )}
          </ul>
        </div>
      )}

      <div className="mb-3 flex items-center gap-1.5">
        <span className="mr-1 text-xs font-semibold uppercase tracking-wide text-muted">
          {t('organizer.schedulePage.grid.viewLabel')}
        </span>
        {(['blocks', 'grid'] as const).map((mode) => (
          <button
            key={mode}
            type="button"
            onClick={() => setViewMode(mode)}
            className={[
              'rounded-full border px-3 py-1 text-xs font-semibold transition-colors',
              viewMode === mode
                ? 'border-accent bg-accent text-accent-foreground'
                : 'border-border bg-surface text-foreground-secondary hover:border-muted',
            ].join(' ')}
          >
            {mode === 'blocks'
              ? t('organizer.schedulePage.grid.viewBlocks')
              : t('organizer.schedulePage.grid.viewDetailed')}
          </button>
        ))}
        <div className="ml-auto flex items-center gap-1.5">
          <CsvExportMenu
            t={t}
            locale={locale}
            label={t('organizer.schedulePage.grid.exportCsv')}
            onExport={exportCsv}
            className="rounded-md border border-border px-3 py-1 text-xs font-medium text-foreground-secondary hover:bg-background"
          />
          <button
            type="button"
            onClick={printSchedule}
            className="rounded-md border border-border px-3 py-1 text-xs font-medium text-foreground-secondary hover:bg-background"
          >
            {t('organizer.schedulePage.grid.print')}
          </button>
        </div>
      </div>

      {/* Retractable LEFT panel: Unscheduled (top) + Configure (below); the
          schedule canvas takes the rest. Collapses to a thin rail. */}
      <div
        className="flex flex-col gap-6 lg:flex-row lg:items-start"
        onDragStartCapture={readOnly ? cancelDrag : undefined}
      >
        <UnscheduledPanel
          readOnly={readOnly}
          panelCollapsed={panelFolded}
          onToggleCollapsed={() => setPanelCollapsed(!panelFolded)}
          panelWidth={panelWidth}
          onBeginResize={beginPanelResize}
          unscheduled={unscheduled}
          unscheduledPools={unscheduledPools}
          unscheduledBracketRounds={unscheduledBracketRounds}
          matchIdsCoveredByPoolBlock={matchIdsCoveredByPoolBlock}
          matchIdsCoveredByBracketRoundBlock={matchIdsCoveredByBracketRoundBlock}
          tickedKeys={tickedKeys}
          onToggleTicked={toggleTicked}
          onScheduleSelected={() => {
            setPlacingSelected(true);
            void scheduleSelected().finally(() => setPlacingSelected(false));
          }}
          placing={placingSelected}
          savingMatchId={saving}
          onUnscheduleDrop={handleUnscheduleDrop}
          onDragStart={beginDrag}
          onDragEnd={endDrag}
          configurePanel={configurePanel}
        />

        {/* Day grid — lice as columns, time as rows. Columns flex to fill the canvas. */}
        <div className="flex-1 min-w-0 overflow-x-auto">
          {lices.length === 0 ? (
            <p className="text-muted text-sm">{t('organizer.schedulePage.blockGrid.noLices')}</p>
          ) : !activeDay ? (
            <p className="text-muted text-sm">{t('organizer.schedulePage.grid.noEventDate')}</p>
          ) : viewMode === 'blocks' ? (
            <>
              {/* Legend (click a tournament to focus) + conflict count + zoom. */}
              <div className="mb-2 flex flex-wrap items-center gap-2">
                {[...tournamentColorByName.keys()].map((name) => {
                  const active = focusedTournament === name;
                  return (
                    <button
                      key={name}
                      type="button"
                      onClick={() => setFocusedTournament(active ? null : name)}
                      className={[
                        'flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors',
                        active
                          ? 'border-strong bg-strong text-strong-foreground'
                          : 'border-border bg-surface text-foreground-secondary hover:bg-background',
                      ].join(' ')}
                    >
                      <span
                        className={`h-2 w-2 rounded-full ${accentClassFor(tournamentColorByName.get(name) ?? null)}`}
                      />
                      <span className="max-w-[10rem] truncate">{name}</span>
                    </button>
                  );
                })}
                {focusedTournament && (
                  <button
                    type="button"
                    onClick={() => setFocusedTournament(null)}
                    className="text-[11px] font-medium text-muted hover:text-foreground-secondary"
                  >
                    {t('organizer.schedulePage.grid.clearFocus')}
                  </button>
                )}
                {conflicts.length > 0 && (
                  <span className="rounded-full border border-danger/30 bg-danger/10 px-2 py-0.5 text-[11px] font-semibold text-danger">
                    {conflicts.length === 1
                      ? t('organizer.schedulePage.grid.conflictBadgeSingular', {
                          count: conflicts.length,
                        })
                      : t('organizer.schedulePage.grid.conflictBadgePlural', {
                          count: conflicts.length,
                        })}
                  </span>
                )}
                {hallFilterControl}
                <div className="ml-auto flex items-center gap-1 text-muted">
                  <span className="text-[11px] font-medium">
                    {t('organizer.schedulePage.grid.zoomLabel')}
                  </span>
                  <button
                    type="button"
                    aria-label={t('organizer.schedulePage.grid.zoomOut')}
                    onClick={() => setSlotHeightPx((h) => zoomToSlotHeight(h - 4))}
                    className="rounded border border-border px-1.5 leading-none hover:bg-background"
                  >
                    −
                  </button>
                  <button
                    type="button"
                    aria-label={t('organizer.schedulePage.grid.zoomIn')}
                    onClick={() => setSlotHeightPx((h) => zoomToSlotHeight(h + 4))}
                    className="rounded border border-border px-1.5 leading-none hover:bg-background"
                  >
                    +
                  </button>
                </div>
              </div>
              <BoardView readOnly={readOnly}>
                <BlockGridView
                  lices={visibleLices}
                  blocks={dayBlocks}
                  breaks={bgvBreaks}
                  tournamentColorByName={tournamentColorByName}
                  baseDate={activeDay}
                  timezone={eventTz}
                  gridEndSlot={gridEndSlot}
                  gridStartHour={gridStartHour}
                  drift={liceDrift}
                  nowSlot={nowSlot}
                  conflictMatchIds={conflictMatchIds}
                  pinnedIds={pinnedIds}
                  readOnly={readOnly}
                  onFree={freeBouts}
                  overlapBlockKeys={overlapBlockKeys}
                  slotHeightPx={slotHeightPx}
                  focusedTournament={focusedTournament}
                  onShiftLice={shiftLiceRemaining}
                  onEditBlock={openRunWindow}
                  onEditBreak={setEditingBreak}
                  onDeleteBlock={unscheduleRunBlock}
                  onDeleteBreak={(brk) =>
                    setPendingBlockDelete(programmeBlocks.find((b) => b.id === brk.id) ?? null)
                  }
                  onResizeBlockTime={resizeBlockTimeTo}
                  onResizeBreakTime={(brk, newEnd) => void resizeBreakTimeTo(brk, newEnd)}
                  onResizeBlockStart={retimeBlockStart}
                  onResizeBreakStart={(brk, newStart) => void resizeBreakStartTo(brk, newStart)}
                  onResizeBlockLices={(block, liceIds) => void changeBlockLices(block, liceIds)}
                  onBlockDragStart={(block) =>
                    beginDrag({ kind: 'viewBlock', matchIds: block.matches.map((m) => m.id) })
                  }
                  onBlockDragEnd={endDrag}
                  onBreakDragStart={(brk) =>
                    beginDrag({ kind: 'viewBreak', id: brk.id, startTime: brk.startTime })
                  }
                  onBreakDragEnd={endDrag}
                  onDropOnLice={handleBlockViewDrop}
                  onEditLice={(id) => setEditingLice(lices.find((l) => l.id === id) ?? null)}
                  onCreateAtCell={(slot) =>
                    setCreatingBreak(
                      newBreakDraftFromCell(
                        slot,
                        t('organizer.schedulePage.grid.breakDefaultLabel'),
                        gridStartHour,
                        openHours.end,
                      ),
                    )
                  }
                  dragOverLiceId={dragOverLiceId}
                  onDragOverLice={setDragOverLiceId}
                />
              </BoardView>
            </>
          ) : (
            <>
              <div className="mb-2 flex flex-wrap items-center gap-2">{hallFilterControl}</div>
              <BoardView readOnly={readOnly}>
                <DetailedGridView
                  visibleLices={visibleLices}
                  gridEndSlot={gridEndSlot}
                  gridStartHour={gridStartHour}
                  rowFor={rowFor}
                  slotOf={(iso) => isoToSlotTz(iso, activeDay)}
                  matches={scheduledOnActiveDay}
                  conflictMatchIds={conflictMatchIds}
                  pinnedIds={pinnedIds}
                  readOnly={readOnly}
                  onFree={freeBouts}
                  savingMatchId={saving}
                  slug={slug}
                  runGroups={headerRunsOnActiveDay}
                  onEditRun={readOnly ? null : openRunOf}
                  onClearRun={askToClearRun}
                  bars={blocksOnActiveDay}
                  resizingBlock={resizingBlock}
                  movingBlockId={movingBlockId}
                  deletingBlockId={deletingBlockId}
                  onDeleteBar={setPendingBlockDelete}
                  onBeginBarResize={beginBlockResize}
                  dragOverCell={dragOverCell}
                  onDragOverCell={setDragOverCell}
                  onDropOnCell={handleDrop}
                  onDragStart={beginDrag}
                  onDragEnd={endDrag}
                  onEditLice={setEditingLice}
                  nowSlot={nowSlot}
                />
              </BoardView>
            </>
          )}
        </div>
      </div>

      {/* Block grid edit popover (name / time / lice span). */}
      {(editingBlock || editingBreak) && (
        <BlockEditPopover
          key={editingBreak ? `brk-${editingBreak.id}` : `blk-${editingBlock?.key ?? ''}`}
          open
          mode={editingBreak ? 'break' : 'block'}
          title={t('organizer.schedulePage.blockGrid.editAria', {
            label: editingBreak ? editingBreak.label : (editingBlock?.label ?? ''),
          })}
          initial={
            editingBreak
              ? {
                  label: editingBreak.label,
                  startHHMM: editingBreak.startTime,
                  endHHMM: editingBreak.endTime,
                  liceIds: [],
                  colorHex: editingBreak.colorHex ?? '',
                  boutLengthMinutes: null,
                }
              : {
                  // From a strip of the Detailed view it is more than the strip: the block's bouts.
                  label: t('organizer.schedulePage.blockGrid.blockAndCount', {
                    label: editingBlock?.label ?? '',
                    count: editingBlock?.matchCount ?? 0,
                  }),
                  startHHMM: openedStartHHMM,
                  endHHMM: editingBlock
                    ? slotToHHMM(isoToSlotTz(editingBlock.endIso, activeDay), gridStartHour)
                    : '',
                  liceIds: editingBlock?.liceIds ?? [],
                  colorHex: '',
                  boutLengthMinutes: openedBoutLength,
                }
          }
          lices={lices}
          defaultColorHex={resolveBlockAccent(
            editingBreak ? editingBreak.kind : 'competition',
            null,
          )}
          busy={blockEditBusy}
          error={saveError}
          movesTheRest={editingBreak !== null}
          onCancel={() => {
            setEditingBlock(null);
            setEditingBreak(null);
          }}
          onSave={savePopover}
        />
      )}

      {/* Create-break popover (double-click an empty grid cell). */}
      {creatingBreak && (
        <BlockEditPopover
          open
          mode="break"
          title={t('organizer.schedulePage.grid.addBreakTitle')}
          initial={creatingBreak}
          lices={lices}
          // createBreakBlock always POSTs blockType: 'break'.
          defaultColorHex={resolveBlockAccent('break', null)}
          busy={blockEditBusy}
          error={saveError}
          onCancel={() => setCreatingBreak(null)}
          onSave={createBreakBlock}
        />
      )}

      {/* Whole-day running-late confirm. Mounted only with a seed and a cut, so
          the dialog never has to describe a delay it cannot apply. */}
      {pendingDelay && dayDelaySeed && delayFromTime ? (
        <RunningLateDialog
          seed={dayDelaySeed}
          fromTime={delayFromTime}
          dayLabel={activeDay ? formatDayLabel(activeDay, localeToBcp47(locale)) : ''}
          preview={dayDelayPreview}
          busy={delayingDay}
          onCancel={() => setPendingDelay(false)}
          onConfirm={(deltaMinutes) => {
            setPendingDelay(false);
            void delayRestOfDay(delayFromTime, deltaMinutes).then((saved) => {
              if (saved) setDelayDone({ minutes: deltaMinutes, piste: null });
            });
          }}
        />
      ) : null}

      {/* Slice 3: Clear-day confirm modal. */}
      <ConfirmDialog
        cancelLabel={t('actions.cancel')}
        open={pendingClear}
        onConfirm={() => void clearActiveDay()}
        onCancel={() => setPendingClear(false)}
        title={t('organizer.schedulePage.grid.clearDayTitle')}
        description={t(
          clearableOnActiveDay.length === 1
            ? 'organizer.schedulePage.grid.clearDayDescSingular'
            : 'organizer.schedulePage.grid.clearDayDescPlural',
          {
            count: clearableOnActiveDay.length,
            day: activeDay
              ? formatDayLabel(activeDay, localeToBcp47(locale))
              : t('organizer.schedulePage.grid.thisDay'),
          },
        )}
        confirmLabel={t('organizer.schedulePage.grid.clearDayConfirm')}
        danger
        busy={clearingDay}
      />

      {/* Clear-run confirm modal (pool cluster or bracket round). */}
      <ConfirmDialog
        cancelLabel={t('actions.cancel')}
        open={pendingRunClear !== null}
        onConfirm={() => pendingRunClear && void clearRun(pendingRunClear)}
        onCancel={() => setPendingRunClear(null)}
        title={
          pendingRunClear
            ? t('organizer.schedulePage.grid.clearRunTitle', { label: pendingRunClear.label })
            : ''
        }
        description={
          pendingRunClear
            ? t(
                pendingRunCount === 1
                  ? 'organizer.schedulePage.grid.clearRunDescSingular'
                  : 'organizer.schedulePage.grid.clearRunDescPlural',
                {
                  count: pendingRunCount,
                  label: `${pendingRunClear.label}${pendingRunClear.tournamentName ? ` (${pendingRunClear.tournamentName})` : ''}`,
                  day: activeDay
                    ? formatDayLabel(activeDay, localeToBcp47(locale))
                    : t('organizer.schedulePage.grid.thisDay'),
                },
              )
            : ''
        }
        confirmLabel={t('organizer.schedulePage.grid.clearConfirm')}
        danger
        busy={clearingRun}
      />

      {/* Inline block-delete confirm modal. */}
      <ConfirmDialog
        cancelLabel={t('actions.cancel')}
        open={pendingBlockDelete !== null}
        onConfirm={() => pendingBlockDelete && void deleteBlock(pendingBlockDelete.id)}
        onCancel={() => setPendingBlockDelete(null)}
        title={
          pendingBlockDelete
            ? t('organizer.schedulePage.grid.deleteBlockTitle', {
                label: pendingBlockDelete.label,
              })
            : ''
        }
        description={
          pendingBlockDelete
            ? t('organizer.schedulePage.grid.deleteBlockDesc', {
                type:
                  pendingBlockDelete.blockType === 'break'
                    ? t('organizer.schedulePage.grid.blockTypeBreak')
                    : t('organizer.schedulePage.grid.blockTypeAdmin'),
                start: pendingBlockDelete.startTime,
                end: pendingBlockDelete.endTime,
              })
            : ''
        }
        confirmLabel={t('organizer.schedulePage.grid.deleteBlockConfirm')}
        danger
        busy={deletingBlockId !== null}
      />

      <UndoMessageLine history={history} bouts={matches} />

      {editingLice && (
        <LiceEditor
          eventId={eventId}
          lice={editingLice}
          onClose={() => setEditingLice(null)}
          onSaved={refetchLices}
        />
      )}
    </div>
  );
}
