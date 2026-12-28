'use client';

/**
 * BlockGridView — the unified, editable schedule board. Pool / bracket-round
 * blocks are placed by start time on a lice-column time grid; a run fanned
 * across several lices is ONE block on those columns, in one piece where they are
 * side by side; each piece is the whole block for a drag or a click. Admin/break blocks
 * are full-width bars. A time ruler runs down the left to the day's end.
 *
 * Each block carries an edit affordance (✎), a bottom edge to resize TIME, and
 * a right edge to resize LICE span (pool relocates, bracket re-fans). Drag a
 * block / an Unscheduled item onto a lice column to (re)place it.
 *
 * Presentational + drag/resize wiring only — the data model comes from
 * `buildScheduleBlocks` and all persistence is the parent's via callbacks.
 */

import { useRef, useState } from 'react';
import { blockTint, hasStartedStatus, isLiveStatus, resolveBlockAccent } from '@myclash/types';
import {
  accentClassFor,
  tintBgClassFor,
  tintBorderClassFor,
  tintTextClassFor,
  NameButton,
} from '@myclash/ui';
import { useI18n } from '@myclash/next-i18n/client';
import type { LiceDrift } from './lice-drift';
import { PinButton } from './PinButton';
import { pisteHeadId } from './asked-piste';
import { DRIFT_NOTICE_MIN } from './day-delay';
import { liceSpanFromDelta } from './lice-span';
import { landingPistes } from './plan-group-drop';
import { liceUtilizationPct } from './lice-utilization';
import { wouldOverlap, type SlotPlacement } from './detect-overlaps';
import {
  LICE_HEADER_HEIGHT_PX,
  MIN_LICE_COL_PX,
  SNAP_SLOTS,
  TIME_LABEL_COL_PX,
  VENUE_HEADER_HEIGHT_PX,
  adjacentRuns,
  computeVenueGroups,
  formatSlotTime,
  isoToSlot,
  resizeStartSlot,
  snapSlot,
  venueColor,
  type ScheduleBlock,
} from '@myclash/schedule-core';

export interface ViewLice {
  id: string;
  name: string;
  venues?: { id: string; name: string } | null;
}

export interface BgvBreak {
  id: string;
  startSlot: number;
  span: number;
  label: string;
  /** The name as stored (`namedRows`): an edit that leaves the name sends this one. */
  storedLabel: string | null;
  startTime: string;
  endTime: string;
  /** 'break' | 'admin' | 'workshop' — drives the bar tint. */
  kind: string;
  /** Optional "#rrggbb" override; falls back to the per-kind tint when null. */
  colorHex?: string | null;
}

interface Props {
  lices: ViewLice[];
  blocks: ScheduleBlock[];
  breaks: BgvBreak[];
  tournamentColorByName: Map<string, string | null>;
  baseDate: string;
  /** Event IANA timezone — the time axis is resolved in it. */
  timezone: string;
  /** Axis origin hour of the day on screen — see `deriveStartHour`. */
  gridStartHour: number;
  gridEndSlot: number;
  drift: Map<string, LiceDrift>;
  nowSlot: number | null;
  /** Match ids in a fighter conflict — tint their block red. */
  conflictMatchIds: Set<string>;
  /** Bouts placed by hand and not started: a block that holds some shows a pin. */
  pinnedIds: ReadonlySet<string>;
  readOnly: boolean;
  onFree: (matchIds: string[]) => void;
  /** Block keys overlapping another block on a shared lice — tint amber. */
  overlapBlockKeys: Set<string>;
  /** Rendered slot height in px (vertical zoom). Slot math stays 5-min. */
  slotHeightPx: number;
  /** When set, dim every block from another tournament (legend focus). */
  focusedTournament: string | null;
  onShiftLice: (liceId: string, driftMin: number) => void;
  onEditBlock: (block: ScheduleBlock) => void;
  onEditBreak: (brk: BgvBreak) => void;
  /** × on a pool/bracket/other run → unschedule its matches. */
  onDeleteBlock: (block: ScheduleBlock) => void;
  /** × on an admin/break bar → delete the programme block. */
  onDeleteBreak: (brk: BgvBreak) => void;
  onResizeBlockTime: (block: ScheduleBlock, newEndSlot: number) => void;
  onResizeBreakTime: (brk: BgvBreak, newEndSlot: number) => void;
  /** Top-edge drag of a run → re-time it to start at the new slot. */
  onResizeBlockStart: (block: ScheduleBlock, newStartSlot: number) => void;
  /** Top-edge drag of an admin/break bar → move its start, end fixed. */
  onResizeBreakStart: (brk: BgvBreak, newStartSlot: number) => void;
  onResizeBlockLices: (block: ScheduleBlock, newLiceIds: string[]) => void;
  onBlockDragStart: (block: ScheduleBlock) => void;
  onBlockDragEnd: () => void;
  /** Drag a full-width admin/break bar to re-time it (cascades later blocks). */
  onBreakDragStart: (brk: BgvBreak) => void;
  onBreakDragEnd: () => void;
  /** Drop on a lice column at a 15-min-snapped slot (vertical position). */
  onDropOnLice: (liceId: string, slot: number) => void;
  /** Double-click an empty cell → start a new break at that 15-min slot. */
  /** The name of a piste was clicked: its window opens. */
  onEditLice: (liceId: string) => void;
  onCreateAtCell: (slot: number) => void;
  dragOverLiceId: string | null;
  onDragOverLice: (liceId: string | null) => void;
}

type TimeResize = { key: string; startSlot: number; previewEndSlot: number };
type StartResize = { key: string; previewStartSlot: number; endSlot: number };
type LiceResize = { key: string; previewIndices: number[] };

export function BlockGridView({
  lices,
  blocks,
  breaks,
  tournamentColorByName,
  baseDate,
  timezone,
  gridStartHour,
  gridEndSlot,
  drift,
  nowSlot,
  conflictMatchIds,
  pinnedIds,
  readOnly,
  onFree,
  overlapBlockKeys,
  slotHeightPx,
  focusedTournament,
  onShiftLice,
  onEditBlock,
  onEditBreak,
  onDeleteBlock,
  onDeleteBreak,
  onResizeBlockTime,
  onResizeBreakTime,
  onResizeBlockStart,
  onResizeBreakStart,
  onResizeBlockLices,
  onBlockDragStart,
  onBlockDragEnd,
  onBreakDragStart,
  onBreakDragEnd,
  onDropOnLice,
  onEditLice,
  onCreateAtCell,
  dragOverLiceId,
  onDragOverLice,
}: Props) {
  const { t } = useI18n();
  const gridRef = useRef<HTMLDivElement | null>(null);
  const [timeResize, setTimeResize] = useState<TimeResize | null>(null);
  const [startResize, setStartResize] = useState<StartResize | null>(null);
  const [liceResize, setLiceResize] = useState<LiceResize | null>(null);
  // Live drag preview ("ghost"): where the dragged block would land + whether
  // it would clash. Span comes from the dragged block (or a 15-min default for
  // sidebar drags); dragKeyRef excludes the moving block from the clash check.
  const [ghost, setGhost] = useState<{
    liceId: string;
    slot: number;
    span: number;
    conflict: boolean;
    /** The columns it covers: every one for an admin/break bar. */
    columns: number[];
  } | null>(null);
  const dragSpanRef = useRef<number | null>(null);
  const dragKeyRef = useRef<string | null>(null);
  /** How far below its top the dragged block was grabbed, in rows: it lands under the hand (UX U33). */
  const dragGrabRef = useRef(0);
  /** The column under the pointer when a run was grabbed. */
  const dragColumnRef = useRef<number | null>(null);
  // While a block/bar is being dragged, blocks/bars go pointer-events:none so
  // HTML5 drag events fall through to the drop columns beneath them — otherwise
  // a block covering a lane (e.g. a long pool) eats every drop over its own
  // footprint and you can't re-time it onto its own area.
  const [dragging, setDragging] = useState(false);

  if (lices.length === 0) {
    return <p className="text-sm text-muted">{t('organizer.schedulePage.blockGrid.noLices')}</p>;
  }

  const liceIndexById = new Map(lices.map((l, i) => [l.id, i]));

  // Slot under a pointer Y, relative to the grid's first body row (after the
  // venue + lice header rows). Used to give block-view drops time precision.
  function slotFromClientY(clientY: number): number {
    const grid = gridRef.current;
    if (!grid) return 0;
    const top = grid.getBoundingClientRect().top + VENUE_HEADER_HEIGHT_PX + LICE_HEADER_HEIGHT_PX;
    return Math.max(0, Math.floor((clientY - top) / slotHeightPx));
  }

  /** The row the TOP of what is dragged lands on. From the sidebar nothing was grabbed: the pointer's. */
  function landingSlot(clientY: number): number {
    return snapSlot(Math.max(0, slotFromClientY(clientY) - dragGrabRef.current));
  }

  // Slot ranges already occupied (other runs + every full-width break bar),
  // excluding the block currently being dragged, for the live clash tint.
  function occupantsExcept(excludeKey: string | null): SlotPlacement[] {
    const out: SlotPlacement[] = [];
    for (const b of blocks) {
      if (b.key === excludeKey) continue;
      out.push({
        liceIds: b.liceIds,
        startSlot: isoToSlot(b.startIso, baseDate, timezone, gridStartHour),
        endSlot: isoToSlot(b.endIso, baseDate, timezone, gridStartHour),
      });
    }
    const allLice = lices.map((l) => l.id);
    for (const brk of breaks) {
      if (`brk:${brk.id}` === excludeKey) continue; // the bar being dragged
      out.push({ liceIds: allLice, startSlot: brk.startSlot, endSlot: brk.startSlot + brk.span });
    }
    return out;
  }
  /** The lices the dragged run leaves: those of its bouts that wait. */
  function draggedFrom(): string[] {
    const dragged = blocks.find((b) => b.key === dragKeyRef.current)?.matches ?? [];
    return dragged.filter((m) => !hasStartedStatus(m.status)).map((m) => m.liceId);
  }
  /** Where the LEFT lice of the dragged run goes when released over this column: a run grabbed
   *  anywhere on its bar and moved straight down stays on its lices. */
  function dropTarget(column: number): string {
    const left = Math.min(...draggedFrom().map((id) => liceIndexById.get(id) ?? Infinity));
    const grabbedAt = dragColumnRef.current;
    const offset = grabbedAt === null || left === Infinity ? 0 : grabbedAt - left;
    return lices[Math.min(lices.length - 1, Math.max(0, column - offset))]!.id;
  }
  /** The lices the dragged item would take when released over this column. */
  function landsOn(column: number): string[] {
    const allLice = lices.map((l) => l.id);
    if (dragKeyRef.current?.startsWith('brk:')) return allLice;
    const target = dropTarget(column);
    const from = draggedFrom();
    return from.length === 0
      ? [target]
      : [...landingPistes(new Set(from), target, allLice).values()];
  }
  // Per-lice load (match runs only, not breaks) for the column-header chip.
  const blockOccupancy = blocks.map((b) => ({
    liceIds: b.liceIds,
    startSlot: isoToSlot(b.startIso, baseDate, timezone, gridStartHour),
    endSlot: isoToSlot(b.endIso, baseDate, timezone, gridStartHour),
  }));

  /** What is drawn of each run: one piece per group of its lices that are side by side. */
  const pieces = blocks.flatMap((block) => {
    const columns =
      liceResize?.key === block.key
        ? liceResize.previewIndices
        : block.liceIds.flatMap((id) => liceIndexById.get(id) ?? []);
    return adjacentRuns(columns).map(([first, last], i, runs) => ({
      block,
      colStart: first + 2,
      colEnd: last + 3,
      isLast: i === runs.length - 1,
    }));
  });

  const venueGroups = computeVenueGroups(lices);
  // Body row for a slot: row 1 = venue band, row 2 = lice header, slot 0 → row 3.
  const rowFor = (slot: number): number => slot + 3;
  const lastRow = gridEndSlot + 3;

  // ── Vertical (time) resize: drag a block/break's bottom edge ──────────────
  function beginTimeResize(
    ev: React.PointerEvent<HTMLDivElement>,
    item: { key: string; startSlot: number; endSlot: number },
    commit: (newEndSlot: number) => void,
  ): void {
    ev.preventDefault();
    ev.stopPropagation();
    const handle = ev.currentTarget;
    handle.setPointerCapture(ev.pointerId);
    const startY = ev.clientY;
    setTimeResize({ key: item.key, startSlot: item.startSlot, previewEndSlot: item.endSlot });

    const clampEnd = (raw: number) => Math.max(item.startSlot + 1, Math.min(gridEndSlot, raw));
    function onMove(e: PointerEvent) {
      const delta = Math.round((e.clientY - startY) / slotHeightPx);
      const next = clampEnd(item.endSlot + delta);
      setTimeResize((prev) =>
        prev && prev.key === item.key ? { ...prev, previewEndSlot: next } : prev,
      );
    }
    function cleanup(e: PointerEvent) {
      handle.releasePointerCapture(e.pointerId);
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onUp);
      handle.removeEventListener('pointercancel', onCancel);
    }
    function onUp(e: PointerEvent) {
      cleanup(e);
      const final = clampEnd(item.endSlot + Math.round((e.clientY - startY) / slotHeightPx));
      setTimeResize(null);
      if (final !== item.endSlot) commit(final);
    }
    function onCancel(e: PointerEvent) {
      cleanup(e);
      setTimeResize(null);
    }
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
    handle.addEventListener('pointercancel', onCancel);
  }

  // ── Top-edge (start) resize: drag a block/break's top edge, end fixed ─────
  function beginStartResize(
    ev: React.PointerEvent<HTMLDivElement>,
    item: { key: string; startSlot: number; endSlot: number },
    commit: (newStartSlot: number) => void,
  ): void {
    ev.preventDefault();
    ev.stopPropagation();
    const handle = ev.currentTarget;
    handle.setPointerCapture(ev.pointerId);
    const startY = ev.clientY;
    setStartResize({ key: item.key, previewStartSlot: item.startSlot, endSlot: item.endSlot });

    // resizeStartSlot snaps to 15 min and clamps into [0, end − 1].
    const clampStart = (raw: number) => resizeStartSlot(raw, item.endSlot);
    function onMove(e: PointerEvent) {
      const delta = Math.round((e.clientY - startY) / slotHeightPx);
      const next = clampStart(item.startSlot + delta);
      setStartResize((prev) =>
        prev && prev.key === item.key ? { ...prev, previewStartSlot: next } : prev,
      );
    }
    function cleanup(e: PointerEvent) {
      handle.releasePointerCapture(e.pointerId);
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onUp);
      handle.removeEventListener('pointercancel', onCancel);
    }
    function onUp(e: PointerEvent) {
      cleanup(e);
      const final = clampStart(item.startSlot + Math.round((e.clientY - startY) / slotHeightPx));
      setStartResize(null);
      if (final !== item.startSlot) commit(final);
    }
    function onCancel(e: PointerEvent) {
      cleanup(e);
      setStartResize(null);
    }
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
    handle.addEventListener('pointercancel', onCancel);
  }

  // ── Horizontal (lice) resize: drag a block's right edge ───────────────────
  function beginLiceResize(ev: React.PointerEvent<HTMLDivElement>, block: ScheduleBlock): void {
    ev.preventDefault();
    ev.stopPropagation();
    const handle = ev.currentTarget;
    handle.setPointerCapture(ev.pointerId);
    const startX = ev.clientX;
    const startIndices = block.liceIds
      .map((id) => liceIndexById.get(id))
      .filter((i): i is number => i != null)
      .sort((a, b) => a - b);
    const colW = Math.max(
      MIN_LICE_COL_PX,
      gridRef.current
        ? (gridRef.current.clientWidth - TIME_LABEL_COL_PX) / lices.length
        : MIN_LICE_COL_PX,
    );
    const spanFor = (dx: number) =>
      liceSpanFromDelta({
        kind: block.kind,
        liceIndices: startIndices,
        deltaCols: Math.round(dx / colW),
        liceCount: lices.length,
      });
    setLiceResize({ key: block.key, previewIndices: startIndices });

    function onMove(e: PointerEvent) {
      const next = spanFor(e.clientX - startX);
      setLiceResize((prev) =>
        prev && prev.key === block.key ? { ...prev, previewIndices: next } : prev,
      );
    }
    function cleanup(e: PointerEvent) {
      handle.releasePointerCapture(e.pointerId);
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onUp);
      handle.removeEventListener('pointercancel', onCancel);
    }
    function onUp(e: PointerEvent) {
      cleanup(e);
      const next = spanFor(e.clientX - startX);
      setLiceResize(null);
      const sameSpan =
        next.length === startIndices.length && next.every((v, i) => v === startIndices[i]);
      if (!sameSpan)
        onResizeBlockLices(
          block,
          next.map((i) => lices[i]!.id),
        );
    }
    function onCancel(e: PointerEvent) {
      cleanup(e);
      setLiceResize(null);
    }
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
    handle.addEventListener('pointercancel', onCancel);
  }

  return (
    <div className="overflow-x-auto pb-2">
      <div
        ref={gridRef}
        className="relative grid w-full"
        style={{
          gridTemplateColumns: `${TIME_LABEL_COL_PX}px repeat(${lices.length}, minmax(${MIN_LICE_COL_PX}px, 1fr))`,
          gridTemplateRows: `${VENUE_HEADER_HEIGHT_PX}px ${LICE_HEADER_HEIGHT_PX}px`,
          gridAutoRows: `${slotHeightPx}px`,
        }}
      >
        {/* Row 1 corner + venue band */}
        <div
          className="sticky left-0 z-30 bg-surface"
          style={{ gridColumn: 1, gridRow: 1, height: VENUE_HEADER_HEIGHT_PX }}
        />
        {venueGroups.map((g, i) => {
          const tint = venueColor(g.venueId);
          return (
            <div
              key={`venue-${i}`}
              className={[
                'sticky top-0 z-20 flex items-center justify-center border-b px-2 text-sm font-semibold truncate',
                tint ? '' : 'border-border bg-background italic text-muted',
              ].join(' ')}
              style={{
                gridColumn: `${g.startIndex + 2} / span ${g.span}`,
                gridRow: 1,
                height: VENUE_HEADER_HEIGHT_PX,
                ...(tint ?? {}),
              }}
            >
              {g.venueName ?? t('organizer.schedulePage.blockGrid.noVenue')}
            </div>
          );
        })}

        {/* Row 2: time-axis corner + per-lice header (name + drift) */}
        <div
          className="sticky left-0 z-30 bg-surface text-[11px] font-semibold uppercase tracking-wide text-muted flex items-end justify-end pr-1 pb-0.5"
          style={{
            gridColumn: 1,
            gridRow: 2,
            top: VENUE_HEADER_HEIGHT_PX,
            height: LICE_HEADER_HEIGHT_PX,
          }}
        >
          {t('organizer.schedulePage.blockGrid.timeAxis')}
        </div>
        {lices.map((lice, idx) => {
          const d = drift.get(lice.id);
          const late = d ? d.driftMin > 0 : false;
          const util = liceUtilizationPct(blockOccupancy, lice.id, gridEndSlot);
          return (
            <div
              key={`head-${lice.id}`}
              id={pisteHeadId(lice.id)}
              className="sticky z-20 flex flex-col items-center justify-center border-b border-border bg-surface px-1 relative"
              style={{
                gridColumn: idx + 2,
                gridRow: 2,
                top: VENUE_HEADER_HEIGHT_PX,
                height: LICE_HEADER_HEIGHT_PX,
              }}
            >
              {util > 0 ? (
                <span
                  className="absolute right-1 top-0.5 text-[11px] font-medium text-muted"
                  title={t('organizer.schedulePage.blockGrid.utilizationTitle', { pct: util })}
                >
                  {util}%
                </span>
              ) : null}
              <NameButton
                onClick={() => onEditLice(lice.id)}
                title={t('organizer.schedulePage.liceEditor.editLabel')}
                className="max-w-full truncate text-xs font-bold uppercase tracking-wider text-foreground-secondary"
              >
                {lice.name}
              </NameButton>
              {d && Math.abs(d.driftMin) >= DRIFT_NOTICE_MIN ? (
                <span className="flex items-center gap-1">
                  <span
                    className={`text-[10px] font-semibold ${late ? 'text-danger' : 'text-success'}`}
                    title={t('organizer.schedulePage.blockGrid.driftBasisTitle', {
                      basis: d.basisLabel,
                    })}
                  >
                    {late
                      ? t('organizer.schedulePage.blockGrid.driftLate', { min: d.driftMin })
                      : t('organizer.schedulePage.blockGrid.driftAhead', { min: -d.driftMin })}
                  </span>
                  {d.pushMin >= DRIFT_NOTICE_MIN ? (
                    <button
                      type="button"
                      onClick={() => onShiftLice(lice.id, d.pushMin)}
                      className="rounded border border-danger/30 px-1 text-[10px] font-medium text-danger hover:bg-danger/10"
                      title={t('organizer.schedulePage.blockGrid.pushLiceTitle')}
                    >
                      +{d.pushMin}
                    </button>
                  ) : null}
                </span>
              ) : d ? (
                <span className="text-[10px] font-medium text-success">
                  {t('organizer.schedulePage.blockGrid.onTime')}
                </span>
              ) : null}
            </div>
          );
        })}

        {/* Faint 15-min gridlines (skip the hour rows, which draw a darker
            line below) so the snap target reads clearly behind the columns. */}
        {Array.from({ length: gridEndSlot }, (_, slot) =>
          slot % SNAP_SLOTS === 0 && slot % 12 !== 0 ? (
            <div
              key={`q-${slot}`}
              aria-hidden="true"
              className="pointer-events-none"
              style={{
                gridColumn: '2 / -1',
                gridRow: rowFor(slot),
                borderTop: '1px solid #f8fafc',
              }}
            />
          ) : null,
        )}

        {/* Left ruler: hour labels + faint full-width hour lines */}
        {Array.from({ length: gridEndSlot }, (_, slot) =>
          slot % 12 === 0 ? (
            <div key={`ruler-${slot}`} className="contents">
              <div
                className="sticky left-0 z-10 flex items-start justify-end bg-surface pr-1 text-[11px] text-muted select-none"
                style={{ gridColumn: 1, gridRow: rowFor(slot), borderTop: '1px solid #e5e7eb' }}
              >
                {formatSlotTime(slot, gridStartHour)}
              </div>
              <div
                aria-hidden="true"
                className="pointer-events-none"
                style={{
                  gridColumn: '2 / -1',
                  gridRow: rowFor(slot),
                  borderTop: '1px solid #f1f5f9',
                }}
              />
            </div>
          ) : null,
        )}

        {/* Per-lice drop columns (behind blocks) */}
        {lices.map((lice, idx) => {
          const isOver = dragOverLiceId === lice.id;
          return (
            <div
              key={`drop-${lice.id}`}
              onDragOver={(e) => {
                e.preventDefault();
                if (!isOver) onDragOverLice(lice.id);
                const slot = landingSlot(e.clientY);
                const span = dragSpanRef.current ?? SNAP_SLOTS;
                const liceIds = landsOn(idx);
                const conflict = wouldOverlap(
                  { liceIds, startSlot: slot, endSlot: slot + span },
                  occupantsExcept(dragKeyRef.current),
                );
                const columns = liceIds.map((id) => liceIndexById.get(id)!);
                setGhost({ liceId: lice.id, slot, span, conflict, columns });
              }}
              onDragLeave={() => {
                if (isOver) onDragOverLice(null);
                // Clear the ghost when leaving a column; re-set on entering the
                // next one. Leaving the grid entirely thus clears it cleanly.
                setGhost((g) => (g?.liceId === lice.id ? null : g));
              }}
              onDrop={(e) => {
                const slot = landingSlot(e.clientY);
                onDragOverLice(null);
                setGhost(null);
                const target = dropTarget(idx);
                dragSpanRef.current = null;
                dragKeyRef.current = null;
                dragColumnRef.current = null;
                dragGrabRef.current = 0;
                onDropOnLice(target, slot);
              }}
              onDoubleClick={(e) => onCreateAtCell(snapSlot(slotFromClientY(e.clientY)))}
              className={[
                'border-l border-border transition-colors',
                isOver
                  ? 'bg-blue-50 ring-2 ring-inset ring-blue-300'
                  : idx % 2 === 1
                    ? 'bg-gray-50/40'
                    : '',
              ].join(' ')}
              style={{ gridColumn: idx + 2, gridRow: `3 / ${lastRow}`, zIndex: 1 }}
            />
          );
        })}

        {/* Break / admin bars — full width */}
        {breaks.map((brk) => {
          const brkKey = `brk:${brk.id}`;
          const startSlot =
            startResize?.key === brkKey ? startResize.previewStartSlot : brk.startSlot;
          const endSlot =
            timeResize?.key === brkKey ? timeResize.previewEndSlot : brk.startSlot + brk.span;
          // No colour picked is not "no tint" — the kind's default accent is
          // what the edit popover's picker rings, so draw exactly that.
          const tint = blockTint(resolveBlockAccent(brk.kind, brk.colorHex));
          return (
            <div
              key={`brk-${brk.id}`}
              draggable
              onDragStart={(e) => {
                dragGrabRef.current = slotFromClientY(e.clientY) - brk.startSlot;
                dragSpanRef.current = Math.max(1, brk.span);
                dragKeyRef.current = brkKey;
                setDragging(true);
                onBreakDragStart(brk);
              }}
              onDragEnd={() => {
                dragGrabRef.current = 0;
                dragSpanRef.current = null;
                dragKeyRef.current = null;
                setDragging(false);
                setGhost(null);
                onBreakDragEnd();
              }}
              className={[
                'group relative flex cursor-grab items-center justify-center overflow-hidden border-y px-2 text-[11px] font-semibold uppercase tracking-wide text-foreground-secondary active:cursor-grabbing',
                dragging ? 'pointer-events-none' : '',
              ].join(' ')}
              style={{
                gridColumn: '2 / -1',
                gridRow: `${rowFor(startSlot)} / ${rowFor(Math.max(startSlot + 1, endSlot))}`,
                zIndex: 6,
                ...tint,
              }}
            >
              <NameButton
                inDragged
                disabled={readOnly}
                onClick={() => onEditBreak(brk)}
                className="truncate"
              >
                {brk.label} ({brk.startTime}–{brk.endTime})
              </NameButton>
              <div className="absolute right-1 top-0.5 flex gap-0.5 opacity-0 group-hover:opacity-100">
                <button
                  type="button"
                  aria-label={t('organizer.schedulePage.blockGrid.editAria', { label: brk.label })}
                  onClick={() => onEditBreak(brk)}
                  className="rounded bg-surface/70 px-1 text-[11px] leading-none text-foreground-secondary hover:bg-surface"
                >
                  ✎
                </button>
                <button
                  type="button"
                  aria-label={t('organizer.schedulePage.blockGrid.deleteAria', {
                    label: brk.label,
                  })}
                  title={t('organizer.schedulePage.blockGrid.deleteBreakTitle')}
                  onClick={() => onDeleteBreak(brk)}
                  className="rounded bg-surface/70 px-1 text-[11px] leading-none text-danger hover:bg-danger/10"
                >
                  ✕
                </button>
              </div>
              <div
                role="separator"
                aria-label={t('organizer.schedulePage.blockGrid.resizeStartAria', {
                  label: brk.label,
                })}
                onPointerDown={(ev) =>
                  beginStartResize(
                    ev,
                    { key: brkKey, startSlot: brk.startSlot, endSlot: brk.startSlot + brk.span },
                    (newStart) => onResizeBreakStart(brk, newStart),
                  )
                }
                className="absolute inset-x-0 top-0 z-30 h-1.5 cursor-row-resize bg-transparent hover:bg-muted/40"
              />
              <div
                role="separator"
                aria-label={t('organizer.schedulePage.blockGrid.resizeAria', { label: brk.label })}
                onPointerDown={(ev) =>
                  beginTimeResize(
                    ev,
                    {
                      key: brkKey,
                      startSlot: brk.startSlot,
                      endSlot: brk.startSlot + brk.span,
                    },
                    (newEnd) => onResizeBreakTime(brk, newEnd),
                  )
                }
                className="absolute inset-x-0 bottom-0 z-30 h-1.5 cursor-row-resize bg-transparent hover:bg-muted/40"
              />
            </div>
          );
        })}

        {/* Pool / bracket blocks — span their lice column(s) */}
        {pieces.map(({ block, colStart, colEnd, isLast }) => {
          const startSlot = isoToSlot(block.startIso, baseDate, timezone, gridStartHour);
          const baseEndSlot = isoToSlot(block.endIso, baseDate, timezone, gridStartHour);
          const endSlot = timeResize?.key === block.key ? timeResize.previewEndSlot : baseEndSlot;
          const effStartSlot =
            startResize?.key === block.key ? startResize.previewStartSlot : startSlot;
          // Tight blocks can be only a slot or two tall — drop label lines that
          // wouldn't fit rather than clipping them. Budget in pixels so it tracks zoom.
          const blockHeightPx = Math.max(1, endSlot - effStartSlot) * slotHeightPx;
          const showSubLine = blockHeightPx >= 28;
          const showTournamentLine = blockHeightPx >= 44;
          const color = tournamentColorByName.get(block.tournamentName ?? '') ?? null;
          const hasConflict = block.matches.some((m) => conflictMatchIds.has(m.id));
          const hasOverlap = overlapBlockKeys.has(block.key);
          const pinnedHere = block.matches.map((m) => m.id).filter((id) => pinnedIds.has(id));
          const allDone =
            block.matches.length > 0 && block.matches.every((m) => m.status === 'completed');
          const anyRunning = block.matches.some((m) => isLiveStatus(m.status));
          // A completed run turns neutral grey at full ink; the Tournament's colour stays on the
          // stripe. It was faded to 60%, which took its text under 3:1 (known-deviations D29).
          const tone = hasConflict
            ? 'border-danger/30 bg-danger/10 text-danger'
            : hasOverlap
              ? 'border-warning/30 bg-warning/10 text-warning'
              : allDone
                ? `${tintBgClassFor('slate')} ${tintBorderClassFor('slate')} ${tintTextClassFor('slate')}`
                : `${tintBgClassFor(color)} ${tintBorderClassFor(color)} ${tintTextClassFor(color)}`;
          // Legend focus: a filter the organiser switches on, so it may fade.
          const dimmed = focusedTournament !== null && block.tournamentName !== focusedTournament;
          const opacityClass = dimmed ? 'opacity-30' : '';
          return (
            <div
              // The last piece holds the right edge: its key stays while that edge is dragged and
              // the pieces join, or the drag would lose its handle.
              key={isLast ? block.key : `${block.key}|${colStart}`}
              draggable
              onDragStart={(e) => {
                const { left, width } = e.currentTarget.getBoundingClientRect();
                dragGrabRef.current = slotFromClientY(e.clientY) - startSlot;
                dragColumnRef.current =
                  colStart - 2 + Math.floor(((e.clientX - left) / width) * (colEnd - colStart));
                dragSpanRef.current = Math.max(1, baseEndSlot - startSlot);
                dragKeyRef.current = block.key;
                setDragging(true);
                onBlockDragStart(block);
              }}
              onDragEnd={() => {
                dragGrabRef.current = 0;
                dragSpanRef.current = null;
                dragKeyRef.current = null;
                dragColumnRef.current = null;
                setDragging(false);
                setGhost(null);
                onBlockDragEnd();
              }}
              title={t('organizer.schedulePage.blockGrid.blockTitle', {
                tournament: block.tournamentName ?? '',
                label: block.label,
                count: block.matchCount,
              })}
              className={[
                'group relative m-px flex cursor-grab flex-col overflow-hidden rounded-md border pl-2.5 pr-1.5 py-1 transition-opacity active:cursor-grabbing',
                tone,
                anyRunning ? 'ring-1 ring-success' : '',
                opacityClass,
                dragging ? 'pointer-events-none' : '',
              ].join(' ')}
              style={{
                gridColumn: `${colStart} / ${colEnd}`,
                gridRow: `${rowFor(effStartSlot)} / ${rowFor(Math.max(effStartSlot + 1, endSlot))}`,
                zIndex: 10,
              }}
            >
              {/* Left color stripe — the tournament's identity accent. */}
              <span
                aria-hidden="true"
                className={`absolute inset-y-0 left-0 w-1 ${accentClassFor(color)}`}
              />
              {block.tournamentName && showTournamentLine ? (
                <span className="flex items-center gap-1 truncate text-[11px] font-semibold uppercase tracking-wide">
                  {anyRunning ? <span className="text-success">●</span> : null}
                  <span className="truncate">{block.tournamentName}</span>
                </span>
              ) : null}
              <span className="flex items-center gap-1 text-sm font-bold leading-tight">
                <NameButton
                  inDragged
                  disabled={readOnly}
                  onClick={() => onEditBlock(block)}
                  className="truncate"
                >
                  {block.label}
                </NameButton>
                {pinnedHere.length > 0 && (
                  <PinButton
                    label={block.label}
                    count={pinnedHere.length}
                    disabled={readOnly}
                    onFree={() => onFree(pinnedHere)}
                  />
                )}
              </span>
              {showSubLine ? (
                <span className="truncate text-xs font-medium">
                  {t('organizer.schedulePage.blockGrid.fightsAndTime', {
                    count: block.matchCount,
                    start: formatSlotTime(startSlot, gridStartHour),
                    end: formatSlotTime(baseEndSlot, gridStartHour),
                  })}
                </span>
              ) : null}
              <div className="absolute right-0.5 top-0.5 flex gap-0.5 opacity-0 group-hover:opacity-100">
                <button
                  type="button"
                  aria-label={t('organizer.schedulePage.blockGrid.editAria', {
                    label: block.label,
                  })}
                  onClick={(e) => {
                    e.stopPropagation();
                    onEditBlock(block);
                  }}
                  className="rounded bg-surface/70 px-1 text-[11px] leading-none text-foreground-secondary hover:bg-surface"
                >
                  ✎
                </button>
                <button
                  type="button"
                  aria-label={t('organizer.schedulePage.blockGrid.unscheduleAria', {
                    label: block.label,
                  })}
                  title={t('organizer.schedulePage.blockGrid.unscheduleTitle')}
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeleteBlock(block);
                  }}
                  className="rounded bg-surface/70 px-1 text-[11px] leading-none text-danger hover:bg-danger/10"
                >
                  ✕
                </button>
              </div>
              {/* top edge — resize START (re-time the run) */}
              <div
                role="separator"
                aria-label={t('organizer.schedulePage.blockGrid.resizeStartAria', {
                  label: block.label,
                })}
                onPointerDown={(ev) =>
                  beginStartResize(
                    ev,
                    { key: block.key, startSlot, endSlot: baseEndSlot },
                    (newStart) => onResizeBlockStart(block, newStart),
                  )
                }
                className="absolute inset-x-0 top-0 z-20 h-1.5 cursor-row-resize bg-transparent hover:bg-black/20"
              />
              {/* bottom edge — resize TIME */}
              <div
                role="separator"
                aria-label={t('organizer.schedulePage.blockGrid.resizeTimeAria', {
                  label: block.label,
                })}
                onPointerDown={(ev) =>
                  beginTimeResize(
                    ev,
                    { key: block.key, startSlot, endSlot: baseEndSlot },
                    (newEnd) => onResizeBlockTime(block, newEnd),
                  )
                }
                className="absolute inset-x-0 bottom-0 z-20 h-1.5 cursor-row-resize bg-transparent hover:bg-black/20"
              />
              {/* right edge — resize LICE span */}
              {isLast && (
                <div
                  role="separator"
                  aria-label={t('organizer.schedulePage.blockGrid.resizeLicesAria', {
                    label: block.label,
                  })}
                  onPointerDown={(ev) => beginLiceResize(ev, block)}
                  className="absolute inset-y-0 right-0 z-20 w-1.5 cursor-col-resize bg-transparent hover:bg-black/20"
                />
              )}
            </div>
          );
        })}

        {/* Drag ghost — where the block/bar would land, with a live time
            readout, on every lice it would take; red when it would clash. */}
        {ghost &&
          adjacentRuns(ghost.columns).map(([first, last]) => (
            <div
              key={`ghost-${first}`}
              aria-hidden="true"
              data-testid="drag-ghost"
              className={[
                'pointer-events-none m-px flex items-center justify-center rounded-md border-2 border-dashed text-[11px] font-semibold',
                ghost.conflict
                  ? 'border-red-500 bg-red-300/40 text-red-700'
                  : 'border-blue-500 bg-blue-300/40 text-blue-700',
              ].join(' ')}
              style={{
                gridColumn: `${first + 2} / ${last + 3}`,
                gridRow: `${rowFor(ghost.slot)} / ${rowFor(ghost.slot + Math.max(1, ghost.span))}`,
                zIndex: 13,
              }}
            >
              {formatSlotTime(ghost.slot, gridStartHour)}–
              {formatSlotTime(ghost.slot + Math.max(1, ghost.span), gridStartHour)}
            </div>
          ))}

        {/* "Now" marker — full-width line on the active day */}
        {nowSlot !== null && nowSlot < gridEndSlot ? (
          <div
            aria-hidden="true"
            className="pointer-events-none"
            style={{
              gridColumn: '2 / -1',
              gridRow: rowFor(nowSlot),
              borderTop: '2px solid #ef4444',
              zIndex: 15,
            }}
          />
        ) : null}
      </div>
    </div>
  );
}
