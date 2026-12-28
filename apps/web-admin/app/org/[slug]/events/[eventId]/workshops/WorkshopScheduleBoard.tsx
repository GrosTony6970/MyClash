'use client';

/**
 * WorkshopScheduleBoard — the `#schedule` tab.
 *
 * Day-tabbed planner: an unscheduled drawer + add-block + grid-window config
 * on the LEFT, the calendar grid on the RIGHT, a toolbar (zoom / CSV / print).
 * Drag-to-(re)schedule with a 15-min snap + a drop-shadow ghost showing the
 * live target time; conflicts cascade DOWN past other workshops AND the day's
 * break bars (fixed obstacles). Workshop cards resize from top or bottom;
 * break bars (Lunch/pause) are full-width, draggable, top/bottom-resizable and
 * deletable. A red "now" line marks the current time; still-overlapping cards
 * are outlined red. The visible window (start/end hour) is configurable, and
 * opens earlier on a day that has something before the start hour picked.
 */

import { useEffect, useRef, useState, type MouseEvent } from 'react';
import {
  GRID_START_HOUR,
  SLOT_HEIGHT_MAX,
  SLOT_HEIGHT_MIN,
  SLOT_MINUTES,
  buildAreaColumns,
  buildColumnBands,
  buildWorkshopSessionBlocks,
  deriveStartHour,
  hhmmToSlot,
  nowSlotForDay,
  resizeStartSlot,
  slotToHHMM,
  slotToTime,
  snapSlot,
  zoomToSlotHeight,
  formatDayLabel,
  initialDay,
  type AreaColumn,
  type BoardVenue,
  type BoardWorkshop,
} from '@myclash/schedule-core';
import { localeToBcp47 } from '@myclash/time';
import {
  CsvExportMenu,
  statusLabel,
  tintBgClassFor,
  tintBorderClassFor,
  tintTextClassFor,
  useToast,
  NameButton,
} from '@myclash/ui';
import { openPrintWindow } from '@/lib/print-window';
import { useI18n } from '@myclash/next-i18n/client';
import { workshopScheduleToCsv } from './workshop-schedule-csv';
import { downloadCsv } from '@/lib/csv-file';
import type { CsvFormat } from '@myclash/types';
import {
  breakTimesFromSlots,
  findWorkshopOverlaps,
  placeWorkshopBlock,
  type Interval,
} from './workshop-placement';
import type { BusyCheck } from './use-instructor-clashes';
import { drawerEntries, sessionRemovedByDrawerDrop, writeDrag } from './workshop-drawer';
import { WorkshopDrawerList } from './WorkshopDrawerList';

export interface WorkshopBreak {
  id: string;
  dayIndex: number;
  startTime: string; // HH:MM
  endTime: string; // HH:MM
  label: string | null;
  color?: string | null;
}

export interface BoardPlacement {
  venueId: string;
  areaId: string | null;
  startTime: string; // ISO
  endTime: string; // ISO
}

/**
 * On an edge of a card: the card is draggable, and the browser would start its own drag from the press,
 * take the pointer away, and the resize would never end. The default of the mouse press is that drag.
 */
const noCardDrag = (e: MouseEvent) => e.preventDefault();

interface Props {
  workshops: BoardWorkshop[];
  venues: BoardVenue[];
  days: string[];
  /** Event IANA timezone — the board axis + placement are resolved in it. */
  timezone: string;
  breaks?: WorkshopBreak[];
  /** The Event is archived: no card is dragged or resized, so `onPlace` is never called. */
  readOnly: boolean;
  /** Session id → why an instructor of it is busy elsewhere then (rulings 553-555). */
  personClashes: ReadonlyMap<string, readonly string[]>;
  /** Until the instructors' fights and refereeing are read, or when they cannot be: said, never
   *  shown as clear. */
  busyCheck: BusyCheck;
  /** The instructors with no profile: nobody can say when they fight or referee. */
  unknownInstructors: readonly string[];
  onPlace: (workshopId: string, sessionId: string | null, placement: BoardPlacement) => void;
  /** A card was clicked: the page opens that session's roster. */
  onBlockClick?: (workshopId: string, sessionId: string) => void;
  onUnschedule?: (sessionId: string) => void;
  onAddBreak?: (dayIndex: number) => void;
  onEditBreak?: (b: WorkshopBreak) => void;
  onUpdateBreak?: (b: WorkshopBreak, times: { startTime: string; endTime: string }) => void;
  onDeleteBreak?: (id: string) => void;
}

// Minimum area-column width. Columns grow to fill the viewport (like the main
// schedule grid's `minmax(MIN, 1fr)` lices); below this they keep their width
// and the board scrolls horizontally instead.
const COL_MIN_WIDTH_PX = 240;
// Fallback width before the viewport has been measured (avoids a first-paint
// flash of mis-sized columns).
const COL_WIDTH_PX = 280;
const GUTTER_PX = 56;
// The board opens at the minimum row height so a whole day fits on one screen;
// the operator can zoom in from there and their choice persists. The key is
// versioned because the initializer below reads storage FIRST — bumping it is
// the only way operators who already have an old zoom stored land on the new
// default instead of staying where they were.
const DEFAULT_ZOOM = SLOT_HEIGHT_MIN;
const ZOOM_KEY = 'myclash.workshops.zoom.v2';
const GRID_KEY = 'myclash.workshops.grid';
const SLOTS_PER_HOUR = 60 / SLOT_MINUTES;

function readGridWindow(): { startHour: number; endHour: number } {
  if (typeof window === 'undefined') return { startHour: GRID_START_HOUR, endHour: 20 };
  try {
    const raw = window.localStorage.getItem(GRID_KEY);
    if (raw) {
      const v = JSON.parse(raw) as { startHour?: number; endHour?: number };
      const startHour = Number.isInteger(v.startHour) ? v.startHour! : GRID_START_HOUR;
      const endHour = Number.isInteger(v.endHour) && v.endHour! > startHour ? v.endHour! : 20;
      return { startHour, endHour };
    }
  } catch {
    /* fall through to defaults */
  }
  return { startHour: GRID_START_HOUR, endHour: 20 };
}

/** Today when the Event runs today (O6), else day 1. */
function openingDay(days: readonly string[], timezone: string): string {
  return initialDay(days, timezone, new Date().toISOString()) ?? days[0] ?? '';
}

export function WorkshopScheduleBoard({
  workshops,
  venues,
  days,
  timezone,
  breaks = [],
  readOnly,
  personClashes,
  busyCheck,
  unknownInstructors,
  onPlace,
  onBlockClick,
  onUnschedule,
  onAddBreak,
  onEditBreak,
  onUpdateBreak,
  onDeleteBreak,
}: Props) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const [activeDay, setActiveDay] = useState<string>(() => openingDay(days, timezone));
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- keep activeDay valid when the days list changes; behaviour-preserving
    if (days.length > 0 && !days.includes(activeDay)) setActiveDay(openingDay(days, timezone));
  }, [days, activeDay, timezone]);

  // Zoom (row height) — persisted on toggle, no setState-in-effect.
  const [slotHeightPx, setSlotHeightPx] = useState<number>(() => {
    if (typeof window === 'undefined') return DEFAULT_ZOOM;
    const stored = Number(window.localStorage.getItem(ZOOM_KEY));
    return Number.isFinite(stored) && stored > 0 ? zoomToSlotHeight(stored) : DEFAULT_ZOOM;
  });
  function zoom(delta: number) {
    setSlotHeightPx((h) => {
      const next = zoomToSlotHeight(h + delta);
      if (typeof window !== 'undefined') window.localStorage.setItem(ZOOM_KEY, String(next));
      return next;
    });
  }

  // Grid window (start/end hour) — persisted, board-local.
  const [grid, setGrid] = useState(readGridWindow);
  const { endHour } = grid;
  function setWindow(next: { startHour: number; endHour: number }) {
    setGrid(next);
    if (typeof window !== 'undefined') window.localStorage.setItem(GRID_KEY, JSON.stringify(next));
  }

  // "Now" line — tick each minute (setState from a timer callback is fine).
  const [nowIso, setNowIso] = useState<string | null>(null);
  useEffect(() => {
    // First tick deferred (setTimeout) so we never setState synchronously in
    // the effect body; then refresh each minute.
    const tick = () => setNowIso(new Date().toISOString());
    const first = setTimeout(tick, 0);
    const id = setInterval(tick, 60_000);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, []);

  const dayIndex = Math.max(0, days.indexOf(activeDay));
  const dayBreaks = breaks.filter((b) => b.dayIndex === dayIndex);
  const columns = buildAreaColumns(venues);
  const bands = buildColumnBands(columns);
  // The sessions the day draws: one with no column is in the drawer.
  const dayStarts = buildWorkshopSessionBlocks(workshops, columns, activeDay, timezone).map(
    (block) => block.startsAt,
  );
  // A card drawn on a later row than its time would be saved at that row's time by its next resize.
  const firstHour = (latest: number) =>
    deriveStartHour(
      dayStarts,
      dayBreaks.map((b) => b.startTime),
      timezone,
      latest,
    );
  const startHour = firstHour(grid.startHour);

  // Size the area columns to fill the grid viewport so the board uses the whole
  // screen (matching the main schedule grid). Measured live so it tracks window
  // resizes and the sidebar collapse; falls back to a fixed width pre-measure
  // and never goes below COL_MIN_WIDTH_PX (so many columns scroll instead of
  // squashing).
  const gridScrollRef = useRef<HTMLDivElement | null>(null);
  const [gridViewportWidth, setGridViewportWidth] = useState(0);
  useEffect(() => {
    const el = gridScrollRef.current;
    if (!el) return;
    const measure = () => setGridViewportWidth(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const colWidth =
    columns.length > 0 && gridViewportWidth > 0
      ? Math.max(COL_MIN_WIDTH_PX, Math.floor((gridViewportWidth - GUTTER_PX) / columns.length))
      : COL_WIDTH_PX;
  const blocks = buildWorkshopSessionBlocks(workshops, columns, activeDay, timezone, startHour);
  const drawer = drawerEntries(workshops, columns);
  const conflictIds = findWorkshopOverlaps(
    blocks.map((b) => ({
      sessionId: b.sessionId,
      columnKey: b.columnKey,
      startSlot: b.startSlot,
      endSlot: b.endSlot,
      cancelled: b.cancelled,
    })),
  );

  // Grid runs to the window end, floored by the latest session/break of the day shown.
  const windowSlots = (endHour - startHour) * SLOTS_PER_HOUR;
  let totalSlots = windowSlots;
  for (const bl of blocks) totalSlots = Math.max(totalSlots, bl.endSlot);
  for (const b of dayBreaks) totalSlots = Math.max(totalSlots, hhmmToSlot(b.endTime, startHour));
  const gridHeight = totalSlots * slotHeightPx;

  /** Day-break bars as immovable obstacle intervals (excluding one being edited). */
  function obstaclesExcept(skipId?: string): Interval[] {
    return dayBreaks
      .filter((b) => b.id !== skipId)
      .map((b) => ({
        slot: hhmmToSlot(b.startTime, startHour),
        span: Math.max(1, hhmmToSlot(b.endTime, startHour) - hhmmToSlot(b.startTime, startHour)),
      }));
  }

  const dragSpanRef = useRef<number>(12);
  const [ghost, setGhost] = useState<{ columnKey: string; slot: number; span: number } | null>(
    null,
  );

  // Commit a workshop placement at (startSlot, span) on a column, cascading
  // overlapping siblings past it + the day's breaks.
  function commitWorkshop(
    workshopId: string,
    sessionId: string | null,
    column: AreaColumn,
    startSlot: number,
    span: number,
    resized = false,
  ) {
    const occupants = blocks
      .filter((bl) => bl.columnKey === column.key && bl.sessionId !== sessionId)
      .map((bl) => ({
        id: bl.sessionId,
        slot: bl.startSlot,
        span: bl.span,
        cancelled: bl.cancelled,
      }));
    const result = placeWorkshopBlock({
      occupants,
      obstacles: obstaclesExcept(),
      dropped: { span: Math.max(1, span), resized },
      dropSlot: startSlot,
      gridEndSlot: totalSlots,
    });
    const toIso = (slot: number, length: number) => ({
      startTime: slotToTime(slot, activeDay, timezone, startHour),
      endTime: slotToTime(slot + length, activeDay, timezone, startHour),
    });
    onPlace(workshopId, sessionId, {
      venueId: column.venueId,
      areaId: column.areaId,
      ...toIso(result.slot, Math.max(1, span)),
    });
    for (const s of result.shifted) {
      const moved = blocks.find((bl) => bl.sessionId === s.id);
      if (!moved) continue;
      onPlace(moved.workshopId, moved.sessionId, {
        venueId: column.venueId,
        areaId: column.areaId,
        ...toIso(s.slot, moved.span),
      });
    }
  }

  function slotFromEvent(rect: DOMRect, clientY: number, span: number): number {
    const raw = snapSlot(Math.max(0, Math.round((clientY - rect.top) / slotHeightPx)));
    return Math.min(raw, Math.max(0, totalSlots - span));
  }

  function handleDragOver(c: AreaColumn, e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const span = dragSpanRef.current;
    setGhost({ columnKey: c.key, slot: slotFromEvent(rect, e.clientY, span), span });
  }

  function handleDrop(column: AreaColumn, e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setGhost(null);
    const workshopId = e.dataTransfer.getData('workshopId');
    // A drag that began before the Event's status was read can still land here.
    if (!workshopId || readOnly) return;
    const sessionId = e.dataTransfer.getData('sessionId') || null;
    const span = Number(e.dataTransfer.getData('span')) || 12;
    const rect = e.currentTarget.getBoundingClientRect();
    commitWorkshop(workshopId, sessionId, column, slotFromEvent(rect, e.clientY, span), span);
  }

  // ── Workshop resize (top or bottom grip) ──────────────────────────────────────
  const [resizing, setResizing] = useState<{
    workshopId: string;
    sessionId: string;
    column: AreaColumn;
    edge: 'top' | 'bottom';
    /** Where the pointer was pressed: the edge follows it from there. */
    pressY: number;
    baseStart: number;
    baseEnd: number;
    curStart: number;
    curEnd: number;
  } | null>(null);
  const resizingRef = useRef(resizing);
  // The release of an edge is also a click on the card, which would open the roster.
  const releasedEdge = useRef(false);
  /** Where the name of a break was pressed. */
  const namePressY = useRef(0);
  useEffect(() => {
    resizingRef.current = resizing;
  }, [resizing]);
  useEffect(() => {
    if (!resizing) return;
    function onMove(ev: PointerEvent) {
      setResizing((cur) => {
        if (!cur) return cur;
        const delta = Math.round((ev.clientY - cur.pressY) / slotHeightPx);
        // A hand that shakes on a session of 10:00 to 10:50 is no change to 10:45.
        if (delta === 0) return { ...cur, curStart: cur.baseStart, curEnd: cur.baseEnd };
        if (cur.edge === 'bottom') {
          const curEnd = Math.min(
            totalSlots,
            Math.max(cur.baseStart + 1, snapSlot(cur.baseEnd + delta)),
          );
          return { ...cur, curStart: cur.baseStart, curEnd };
        }
        const curStart = resizeStartSlot(cur.baseStart + delta, cur.baseEnd);
        return { ...cur, curStart, curEnd: cur.baseEnd };
      });
    }
    function onUp() {
      const r = resizingRef.current;
      // An edge that did not move saves nothing: a save tells the people that the session moved.
      if (r && (r.curStart !== r.baseStart || r.curEnd !== r.baseEnd)) {
        commitWorkshop(
          r.workshopId,
          r.sessionId,
          r.column,
          r.curStart,
          r.curEnd - r.curStart,
          true,
        );
      }
      setResizing(null);
      // The click comes right after the release, before any timer.
      releasedEdge.current = true;
      window.setTimeout(() => (releasedEdge.current = false), 0);
    }
    /** The browser took the pointer away (a touch that became a scroll): nothing was chosen. */
    function onCancel() {
      setResizing(null);
    }
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp, { once: true });
    window.addEventListener('pointercancel', onCancel, { once: true });
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resizing?.sessionId, resizing?.edge]);

  // ── Break move / resize (pointer) ─────────────────────────────────────────────
  const [breakDrag, setBreakDrag] = useState<{
    id: string;
    mode: 'move' | 'top' | 'bottom';
    pressY: number;
    baseStart: number;
    baseEnd: number;
    curStart: number;
    curEnd: number;
  } | null>(null);
  const breakDragRef = useRef(breakDrag);
  useEffect(() => {
    breakDragRef.current = breakDrag;
  }, [breakDrag]);
  useEffect(() => {
    if (!breakDrag) return;
    function onMove(ev: PointerEvent) {
      setBreakDrag((cur) => {
        if (!cur) return cur;
        const delta = Math.round((ev.clientY - cur.pressY) / slotHeightPx);
        if (delta === 0) return { ...cur, curStart: cur.baseStart, curEnd: cur.baseEnd };
        const dur = cur.baseEnd - cur.baseStart;
        if (cur.mode === 'move') {
          const curStart = Math.min(Math.max(0, snapSlot(cur.baseStart + delta)), totalSlots - dur);
          return { ...cur, curStart, curEnd: curStart + dur };
        }
        if (cur.mode === 'bottom') {
          const curEnd = Math.min(
            totalSlots,
            Math.max(cur.baseStart + 1, snapSlot(cur.baseEnd + delta)),
          );
          return { ...cur, curStart: cur.baseStart, curEnd };
        }
        return {
          ...cur,
          curStart: resizeStartSlot(cur.baseStart + delta, cur.baseEnd),
          curEnd: cur.baseEnd,
        };
      });
    }
    function onUp() {
      const d = breakDragRef.current;
      const b = dayBreaks.find((x) => x.id === d?.id);
      // A click moves nothing, so it saves nothing.
      const moved = d && (d.curStart !== d.baseStart || d.curEnd !== d.baseEnd);
      if (moved && b && onUpdateBreak) {
        onUpdateBreak(b, breakTimesFromSlots(d.curStart, d.curEnd, startHour));
      }
      setBreakDrag(null);
    }
    function onCancel() {
      setBreakDrag(null);
    }
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp, { once: true });
    window.addEventListener('pointercancel', onCancel, { once: true });
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [breakDrag?.id, breakDrag?.mode]);

  const hourLines: number[] = [];
  for (let s = 0; s <= totalSlots; s += SLOTS_PER_HOUR) hourLines.push(s);
  const nowSlot = nowIso ? nowSlotForDay(nowIso, activeDay, timezone, startHour) : null;

  function exportCsv(format: CsvFormat) {
    const csv = workshopScheduleToCsv(
      workshops.map((w) => ({
        title: w.title,
        category: w.category ?? null,
        level: w.level ?? null,
        capacity: w.capacity ?? null,
        instructorNames: w.instructorNames ?? [],
        sessions: w.sessions,
      })),
      venues,
      timezone,
      [
        t('organizer.csvColumns.day'),
        t('organizer.csvColumns.venue'),
        t('organizer.csvColumns.area'),
        t('organizer.csvColumns.start'),
        t('organizer.csvColumns.end'),
        t('organizer.csvColumns.workshop'),
        t('organizer.csvColumns.instructor'),
        t('organizer.csvColumns.category'),
        t('organizer.csvColumns.level'),
        t('organizer.csvColumns.booked'),
        t('organizer.csvColumns.capacity'),
      ],
      {
        venue: t('organizer.csvColumns.venueRemoved'),
        area: t('organizer.csvColumns.areaRemoved'),
        cancelled: statusLabel('workshopSession', 'cancelled', t),
      },
      format,
    );
    downloadCsv('workshops.csv', csv);
  }

  function printDay() {
    const colName = (key: string) => {
      const c = columns.find((x) => x.key === key);
      return c ? `${c.venueName}${c.areaName ? ` · ${c.areaName}` : ''}` : '';
    };
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const rows = [...blocks]
      .sort((a, b) => a.startSlot - b.startSlot)
      .map(
        (bl) =>
          `<tr><td>${slotToHHMM(bl.startSlot, startHour)}–${slotToHHMM(bl.endSlot, startHour)}</td><td>${esc(
            colName(bl.columnKey),
          )}</td><td>${esc(bl.title)}</td><td>${esc(bl.instructorNames.join(', '))}</td><td>${esc(
            [bl.category, bl.level].filter(Boolean).join(' · '),
          )}</td><td>${bl.confirmedCount}/${bl.capacity ?? '∞'}</td></tr>`,
      )
      .join('');
    const printTitle = esc(
      t('organizer.workshopsPage.board.printTitle', {
        day: formatDayLabel(activeDay, localeToBcp47(locale)),
      }),
    );
    const headers = [
      t('organizer.workshopsPage.board.printColTime'),
      t('organizer.workshopsPage.board.printColVenue'),
      t('organizer.workshopsPage.board.printColWorkshop'),
      t('organizer.workshopsPage.board.printColInstructor'),
      t('organizer.workshopsPage.board.printColCategoryLevel'),
      t('organizer.workshopsPage.board.printColSlots'),
    ]
      .map((h) => `<th>${esc(h)}</th>`)
      .join('');
    openPrintWindow(
      `<!doctype html><html><head><title>${printTitle}</title>` +
        `<style>body{font-family:system-ui,sans-serif;padding:24px;color:#111}h1{font-size:18px}` +
        `table{border-collapse:collapse;width:100%;font-size:12px}th,td{border:1px solid #ccc;padding:4px 8px;text-align:left}th{background:#f3f4f6}</style></head>` +
        `<body><h1>${printTitle}</h1><table><thead><tr>` +
        headers +
        `</tr></thead><tbody>${rows}</tbody></table></body></html>`,
      () => toast.error(t('organizer.printWindow.popupBlocked')),
    );
  }

  const hourOptions = (lo: number, hi: number) => {
    const out: number[] = [];
    for (let h = lo; h <= hi; h++) out.push(h);
    return out;
  };

  return (
    <div className="flex flex-col gap-3">
      {busyCheck === 'failed' && (
        <p role="status" className="text-sm text-warning">
          {t('organizer.workshopsPage.board.busyUnchecked')}
        </p>
      )}
      {busyCheck === 'checking' && (
        <p role="status" className="text-sm text-muted">
          {t('organizer.workshopsPage.board.busyChecking')}
        </p>
      )}
      {unknownInstructors.length > 0 && (
        <p role="note" className="text-sm text-info">
          {t('organizer.workshopsPage.board.unknownInstructors', {
            names: unknownInstructors.join(', '),
          })}
        </p>
      )}
      {/* Day tabs + toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        {days.length > 1 &&
          days.map((d, i) => (
            <button
              key={d}
              type="button"
              onClick={() => setActiveDay(d)}
              className={[
                'rounded-lg px-3 py-1 text-sm font-medium',
                d === activeDay
                  ? 'bg-accent text-accent-foreground'
                  : 'bg-border text-foreground-secondary hover:bg-border',
              ].join(' ')}
            >
              {t('organizer.schedulePage.grid.dayTab', {
                n: i + 1,
                date: formatDayLabel(d, localeToBcp47(locale)),
              })}
            </button>
          ))}
        <div className="ml-auto flex items-center gap-1 text-muted">
          <span className="text-[11px] font-medium">
            {t('organizer.schedulePage.grid.zoomLabel')}
          </span>
          <button
            type="button"
            aria-label={t('organizer.schedulePage.grid.zoomOut')}
            onClick={() => zoom(-4)}
            disabled={slotHeightPx <= SLOT_HEIGHT_MIN}
            className="rounded border border-border px-1.5 leading-none hover:bg-background disabled:opacity-40"
          >
            −
          </button>
          <button
            type="button"
            aria-label={t('organizer.schedulePage.grid.zoomIn')}
            onClick={() => zoom(4)}
            disabled={slotHeightPx >= SLOT_HEIGHT_MAX}
            className="rounded border border-border px-1.5 leading-none hover:bg-background disabled:opacity-40"
          >
            +
          </button>
          <CsvExportMenu
            t={t}
            locale={locale}
            label={t('organizer.schedulePage.grid.exportCsv')}
            onExport={exportCsv}
            className="ml-2 rounded-md border border-border px-3 py-1 text-xs font-medium text-foreground-secondary hover:bg-background"
          />
          <button
            type="button"
            onClick={printDay}
            className="rounded-md border border-border px-3 py-1 text-xs font-medium text-foreground-secondary hover:bg-background"
          >
            {t('organizer.schedulePage.grid.print')}
          </button>
        </div>
      </div>

      <div className="flex gap-4">
        {/* Workshop drawer + add-block + grid window (LEFT) */}
        <aside
          className="w-60 shrink-0"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            // Only a card dragged off the grid is removed: a drag released inside the drawer
            // began there.
            const sessionId = sessionRemovedByDrawerDrop(e.dataTransfer);
            if (sessionId && onUnschedule) onUnschedule(sessionId);
            setGhost(null);
          }}
        >
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted">
            {t('organizer.workshopsPage.board.drawerTitle')}
          </h3>
          <p className="mb-2 text-xs text-muted">{t('organizer.workshopsPage.board.drawerHint')}</p>
          <WorkshopDrawerList
            entries={drawer}
            timezone={timezone}
            readOnly={readOnly}
            onDragStart={(span) => {
              dragSpanRef.current = span;
            }}
            onDragEnd={() => setGhost(null)}
          />
          {onAddBreak && (
            <button
              type="button"
              onClick={() => onAddBreak(dayIndex)}
              className="mt-3 w-full rounded-lg border border-dashed border-border px-3 py-2 text-xs font-semibold text-foreground-secondary hover:border-border hover:text-foreground"
            >
              {t('organizer.schedulePage.planner.addBlock')}
            </button>
          )}

          {/* Grid window config */}
          <div className="mt-4 rounded-lg border border-border p-3">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">
              {t('organizer.workshopsPage.board.gridWindow')}
            </p>
            <div className="flex items-center gap-2 text-xs">
              <label className="flex items-center gap-1">
                {t('organizer.schedulePage.editPopover.startLabel')}
                <select
                  value={startHour}
                  onChange={(e) => setWindow({ startHour: Number(e.target.value), endHour })}
                  className="rounded border border-border px-1.5 py-1"
                >
                  {hourOptions(0, firstHour(endHour - 1)).map((h) => (
                    <option key={h} value={h}>
                      {String(h).padStart(2, '0')}:00
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex items-center gap-1">
                {t('organizer.schedulePage.editPopover.endLabel')}
                <select
                  value={endHour}
                  onChange={(e) => setWindow({ ...grid, endHour: Number(e.target.value) })}
                  className="rounded border border-border px-1.5 py-1"
                >
                  {hourOptions(grid.startHour + 1, 24).map((h) => (
                    <option key={h} value={h}>
                      {String(h).padStart(2, '0')}:00
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>
        </aside>

        {/* Grid (RIGHT) */}
        <div ref={gridScrollRef} className="flex-1 overflow-x-auto">
          {columns.length === 0 ? (
            <p className="text-sm text-warning">{t('organizer.workshopsPage.board.noVenues')}</p>
          ) : (
            <div className="inline-flex flex-col">
              {/* Venue band row */}
              <div className="flex" style={{ marginLeft: GUTTER_PX }}>
                {bands.map((band) => (
                  <div
                    key={band.venueId}
                    className="border-b border-r border-border bg-background px-2 py-2 text-center text-lg font-bold text-foreground truncate"
                    style={{ width: band.span * colWidth }}
                  >
                    {band.venueName}
                  </div>
                ))}
              </div>
              {/* Area header row */}
              <div className="flex" style={{ marginLeft: GUTTER_PX }}>
                {columns.map((c) => (
                  <div
                    key={c.key}
                    className="border-b border-r border-border px-2 py-1 text-center text-[11px] text-muted truncate"
                    style={{ width: colWidth }}
                  >
                    {c.areaName ?? '—'}
                  </div>
                ))}
              </div>

              {/* Grid body */}
              <div className="flex" style={{ height: gridHeight }}>
                {/* Time gutter */}
                <div className="relative" style={{ width: GUTTER_PX, height: gridHeight }}>
                  {hourLines.map((s) => (
                    <div
                      key={s}
                      className="absolute right-1 -translate-y-1/2 font-mono text-[10px] text-muted"
                      style={{ top: s * slotHeightPx }}
                    >
                      {slotToHHMM(s, startHour)}
                    </div>
                  ))}
                </div>

                {/* Columns + full-width overlays (breaks, now-line) */}
                <div
                  className="relative flex"
                  style={{ width: columns.length * colWidth, height: gridHeight }}
                >
                  {columns.map((c) => (
                    <div
                      key={c.key}
                      onDragOver={(e) => handleDragOver(c, e)}
                      onDrop={(e) => handleDrop(c, e)}
                      className="relative border-r border-border"
                      style={{ width: colWidth, height: gridHeight }}
                    >
                      {hourLines.map((s) => (
                        <div
                          key={s}
                          className="absolute left-0 right-0 border-t border-border"
                          style={{ top: s * slotHeightPx }}
                        />
                      ))}

                      {/* Drop-shadow ghost with live time */}
                      {ghost && ghost.columnKey === c.key && (
                        <div
                          aria-hidden="true"
                          className="pointer-events-none absolute left-0.5 right-0.5 z-20 flex items-start justify-center rounded-md border-2 border-dashed border-accent bg-accent/20 text-xs font-mono font-semibold text-accent shadow-lg"
                          style={{
                            top: ghost.slot * slotHeightPx,
                            height: ghost.span * slotHeightPx,
                          }}
                        >
                          <span className="mt-0.5">
                            {slotToHHMM(ghost.slot, startHour)}–
                            {slotToHHMM(ghost.slot + ghost.span, startHour)}
                          </span>
                        </div>
                      )}

                      {/* Workshop cards */}
                      {blocks
                        .filter((bl) => bl.columnKey === c.key)
                        .map((bl) => {
                          const r = resizing?.sessionId === bl.sessionId ? resizing : null;
                          const startSlot = r ? r.curStart : bl.startSlot;
                          const endSlot = r ? r.curEnd : bl.endSlot;
                          const span = endSlot - startSlot;
                          const roomClash = conflictIds.has(bl.sessionId);
                          const personLines = personClashes.get(bl.sessionId) ?? [];
                          const conflict = roomClash || personLines.length > 0;
                          const overBreak = dayBreaks.some(
                            (br) =>
                              hhmmToSlot(br.startTime, startHour) < endSlot &&
                              startSlot < hhmmToSlot(br.endTime, startHour),
                          );
                          const color = bl.color;
                          // A cancelled card is struck through and stays put (rulings 526, 528).
                          const fixed = readOnly || bl.cancelled;
                          const struck = bl.cancelled ? 'line-through' : '';
                          // Over a break the edges alone are above its bar: under it they could
                          // not be pulled, and a whole card would hide the bar's own buttons.
                          const grip = overBreak ? 'z-20' : '';
                          return (
                            <div
                              key={bl.sessionId}
                              draggable={!fixed}
                              onDragStart={(e) => {
                                dragSpanRef.current = bl.span;
                                writeDrag(e.dataTransfer, {
                                  workshopId: bl.workshopId,
                                  sessionId: bl.sessionId,
                                  span: bl.span,
                                  from: 'grid',
                                });
                              }}
                              onDragEnd={() => setGhost(null)}
                              role="button"
                              tabIndex={0}
                              onClick={() => {
                                if (!releasedEdge.current)
                                  onBlockClick?.(bl.workshopId, bl.sessionId);
                              }}
                              onKeyDown={(e) => {
                                // A key pressed on the card's own ✕ is for the ✕.
                                if (e.target !== e.currentTarget) return;
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  onBlockClick?.(bl.workshopId, bl.sessionId);
                                }
                              }}
                              title={
                                bl.cancelled
                                  ? `${statusLabel('workshopSession', 'cancelled', t)} · ${bl.title}`
                                  : [
                                      roomClash
                                        ? t('organizer.workshopsPage.board.overlapsTitle', {
                                            title: bl.title,
                                          })
                                        : bl.title,
                                      ...personLines,
                                    ].join('\n')
                              }
                              className={[
                                'group absolute overflow-hidden rounded-md border px-1.5 py-1 shadow-sm',
                                // A filter would hold the edges down with the card, under the bar.
                                overBreak ? '' : 'hover:brightness-95',
                                // A live and a cancelled card in one room and hour: side by side (552).
                                bl.lane === 'start'
                                  ? 'left-0.5 right-1/2'
                                  : bl.lane === 'end'
                                    ? 'left-1/2 right-0.5'
                                    : 'left-0.5 right-0.5',
                                fixed ? '' : 'cursor-grab',
                                // While resized it may cross a cancelled card at full width: on top.
                                r ? 'z-20' : '',
                                // Cancelled: neutral grey at full ink, struck through. It was the
                                // colour at 60%, under 3:1 (known-deviations D29).
                                conflict
                                  ? 'border-danger bg-danger/10 text-danger ring-2 ring-danger'
                                  : bl.cancelled
                                    ? `${tintBgClassFor('slate')} ${tintBorderClassFor('slate')} ${tintTextClassFor('slate')}`
                                    : `${tintBgClassFor(color)} ${tintBorderClassFor(color)} ${tintTextClassFor(color)}`,
                              ].join(' ')}
                              style={{ top: startSlot * slotHeightPx, height: span * slotHeightPx }}
                            >
                              {onUnschedule && (
                                <button
                                  type="button"
                                  aria-label={t('organizer.workshopsPage.board.unscheduleAria')}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onUnschedule(bl.sessionId);
                                  }}
                                  className="absolute right-0.5 top-0.5 z-10 rounded px-1 text-sm leading-none opacity-0 hover:bg-black/10 group-hover:opacity-100"
                                >
                                  ×
                                </button>
                              )}
                              {/* Top resize grip */}
                              {!fixed && (
                                <span
                                  onMouseDown={noCardDrag}
                                  onPointerDown={(e) => {
                                    e.stopPropagation();
                                    setResizing({
                                      workshopId: bl.workshopId,
                                      sessionId: bl.sessionId,
                                      column: c,
                                      edge: 'top',
                                      pressY: e.clientY,
                                      baseStart: bl.startSlot,
                                      baseEnd: bl.endSlot,
                                      curStart: bl.startSlot,
                                      curEnd: bl.endSlot,
                                    });
                                  }}
                                  className={`absolute left-0 right-0 top-0 h-1.5 touch-none cursor-ns-resize bg-black/15 ${grip}`}
                                />
                              )}
                              {bl.cancelled && (
                                <span className="block text-xs font-semibold uppercase">
                                  {statusLabel('workshopSession', 'cancelled', t)}
                                </span>
                              )}
                              <span className={`block truncate pr-3 text-base font-bold ${struck}`}>
                                {bl.title}
                              </span>
                              <span className={`block font-mono text-sm ${struck}`}>
                                {slotToHHMM(startSlot, startHour)}–{slotToHHMM(endSlot, startHour)}
                              </span>
                              {bl.instructorNames.length > 0 && (
                                <span className="block truncate text-sm">
                                  {bl.instructorNames.join(', ')}
                                </span>
                              )}
                              {(bl.category || bl.level) && (
                                <span className="block truncate text-xs">
                                  {[bl.category, bl.level].filter(Boolean).join(' · ')}
                                </span>
                              )}
                              <span className="block text-xs">
                                {bl.confirmedCount}/{bl.capacity ?? '∞'}
                              </span>
                              {/* Bottom resize grip */}
                              {!fixed && (
                                <span
                                  onMouseDown={noCardDrag}
                                  onPointerDown={(e) => {
                                    e.stopPropagation();
                                    setResizing({
                                      workshopId: bl.workshopId,
                                      sessionId: bl.sessionId,
                                      column: c,
                                      edge: 'bottom',
                                      pressY: e.clientY,
                                      baseStart: bl.startSlot,
                                      baseEnd: bl.endSlot,
                                      curStart: bl.startSlot,
                                      curEnd: bl.endSlot,
                                    });
                                  }}
                                  className={`absolute bottom-0 left-0 right-0 h-1.5 touch-none cursor-ns-resize bg-black/15 ${grip}`}
                                />
                              )}
                            </div>
                          );
                        })}
                    </div>
                  ))}

                  {/* Full-width break bars (draggable, resizable, deletable) */}
                  {dayBreaks.map((b) => {
                    const d = breakDrag?.id === b.id ? breakDrag : null;
                    const startSlot = d ? d.curStart : hhmmToSlot(b.startTime, startHour);
                    const endSlot = d ? d.curEnd : hhmmToSlot(b.endTime, startHour);
                    const h = Math.max(slotHeightPx, (endSlot - startSlot) * slotHeightPx);
                    const tint = b.color
                      ? { backgroundColor: `${b.color}33`, borderColor: b.color }
                      : undefined;
                    return (
                      <div
                        key={b.id}
                        onPointerDown={(e) => {
                          // No save to send the move to: the bar stays where it is.
                          if (!onUpdateBreak) return;
                          setBreakDrag({
                            id: b.id,
                            mode: 'move',
                            pressY: e.clientY,
                            baseStart: startSlot,
                            baseEnd: endSlot,
                            curStart: startSlot,
                            curEnd: endSlot,
                          });
                          e.preventDefault();
                        }}
                        className="group absolute left-0 right-0 z-10 cursor-grab select-none overflow-hidden border-y border-border bg-border/70 px-2 py-0.5 text-foreground-secondary"
                        style={{ top: startSlot * slotHeightPx, height: h, ...tint }}
                      >
                        {/* Top resize grip */}
                        {onUpdateBreak && (
                          <span
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              setBreakDrag({
                                id: b.id,
                                mode: 'top',
                                pressY: e.clientY,
                                baseStart: startSlot,
                                baseEnd: endSlot,
                                curStart: startSlot,
                                curEnd: endSlot,
                              });
                            }}
                            className="absolute left-0 right-0 top-0 h-1.5 touch-none cursor-ns-resize bg-muted/50"
                          />
                        )}
                        <span
                          onPointerDown={(e) => (namePressY.current = e.clientY)}
                          // The bar is pulled from its name too: a click that ends a pull opens nothing.
                          // A key's click has no place (`detail` 0).
                          onClickCapture={(e) => {
                            const pulled = Math.abs(e.clientY - namePressY.current) > 3;
                            if (e.detail > 0 && pulled) e.stopPropagation();
                          }}
                        >
                          <NameButton
                            disabled={!onEditBreak}
                            onClick={() => onEditBreak?.(b)}
                            className="text-sm font-semibold"
                          >
                            {b.label ?? t('organizer.schedulePage.grid.breakDefaultLabel')}
                          </NameButton>
                        </span>
                        <span className="ml-2 font-mono text-xs">
                          {slotToHHMM(startSlot, startHour)}–{slotToHHMM(endSlot, startHour)}
                        </span>
                        {onDeleteBreak && (
                          <button
                            type="button"
                            aria-label={t('organizer.workshopsPage.board.deleteBlockAria')}
                            onPointerDown={(e) => e.stopPropagation()}
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeleteBreak(b.id);
                            }}
                            className="absolute right-1 top-0.5 rounded px-1 text-sm leading-none text-muted opacity-0 hover:bg-border hover:text-foreground group-hover:opacity-100"
                          >
                            ×
                          </button>
                        )}
                        {onEditBreak && (
                          <button
                            type="button"
                            aria-label={t('organizer.workshopsPage.board.editBlockAria')}
                            onPointerDown={(e) => e.stopPropagation()}
                            onClick={(e) => {
                              e.stopPropagation();
                              onEditBreak(b);
                            }}
                            className="absolute bottom-0.5 right-1 rounded px-1 text-[11px] leading-none text-muted opacity-0 hover:text-foreground group-hover:opacity-100"
                          >
                            {t('organizer.workshopsPage.board.editShort')}
                          </button>
                        )}
                        {/* Bottom resize grip */}
                        {onUpdateBreak && (
                          <span
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              setBreakDrag({
                                id: b.id,
                                mode: 'bottom',
                                pressY: e.clientY,
                                baseStart: startSlot,
                                baseEnd: endSlot,
                                curStart: startSlot,
                                curEnd: endSlot,
                              });
                            }}
                            className="absolute bottom-0 left-0 right-0 h-1.5 touch-none cursor-ns-resize bg-muted/50"
                          />
                        )}
                      </div>
                    );
                  })}

                  {/* "Now" line */}
                  {nowSlot !== null && nowSlot <= totalSlots && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute left-0 right-0 z-30 border-t-2 border-danger"
                      style={{ top: nowSlot * slotHeightPx }}
                    >
                      <span className="absolute -top-2 left-0 rounded bg-danger px-1 text-[11px] font-bold text-danger-foreground">
                        {slotToHHMM(nowSlot, startHour)}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
