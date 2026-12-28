/**
 * Server loader for the public workshop schedule grid — the spectator view of
 * the organizer's workshop board.
 *
 * Columns, bands and blocks all come from @myclash/schedule-core's
 * `workshop-board-geometry`, the SAME pure module the admin board uses, so the
 * two surfaces can't drift on placement. What differs is deliberate:
 *
 *  - Venues come from the event-linked public list, not the org catalogue, so
 *    spectators don't see empty rooms the organizer merely could drag into.
 *  - A day outside the Event's dates has a tab when a session is on it.
 *
 * Both draw the hours of each day (ruling 1878), and more only for something outside them.
 *
 * Server-only (plain `fetch`, `cache: 'no-store'`).
 */

import { zonedDay } from '@myclash/time';
import {
  buildAreaColumns,
  buildColumnBands,
  buildWorkshopSessionBlocks,
  calendarHours,
  computeGridEndSlot,
  eachDay,
  deriveStartHour,
  hhmmToSlot,
  unplacedSessions,
  type AreaColumn,
  type BoardWorkshop,
  type ColumnBand,
  type WorkshopBlock,
} from '@myclash/schedule-core';
import { isCancelledSession } from '@/components/workshops/session-cancelled';
import { fetchDayHours } from '../../_lib/fetch-day-hours';
import { eventOrNotFound } from '../../../_lib/event-or-not-found';
import {
  fetchVenues,
  fetchWorkshopBreaks,
  fetchWorkshops,
  type PublicWorkshop,
  type PublicWorkshopBreak,
} from '../../../home/_lib/public-event-data';

export interface WorkshopGridDay {
  index: number;
  dayKey: string;
  /** The hour of slot 0. */
  startHour: number;
  /** Vertical extent of this day, in slots from `startHour`. */
  endSlot: number;
}

export interface WorkshopGridBlock extends WorkshopBlock {
  dayIndex: number;
  /** Resolved server-side so link policy stays off the client. */
  href: string;
}

/** A workshop the grid can't place — rendered as a list beside it. */
export interface UnlistedWorkshop {
  /** The session's id, or the Workshop's when it has no session: a Workshop may list twice. */
  key: string;
  id: string;
  title: string;
  color: string | null;
  category: string | null;
  level: string | null;
  instructorNames: string[];
  /** Set for `unplaced` (it has a time, just nowhere to put it); null for `undated`. */
  startsAt: string | null;
  href: string;
  /** The session was cancelled: struck through (ruling 526). */
  cancelled: boolean;
}

export interface WorkshopScheduleData {
  tz: string;
  days: WorkshopGridDay[];
  columns: AreaColumn[];
  bands: ColumnBand[];
  blocks: WorkshopGridBlock[];
  breaks: PublicWorkshopBreak[];
  /** No session or no start time — invisible everywhere else on the site. */
  undated: UnlistedWorkshop[];
  /** Timed, but its venue isn't one of the grid's columns. */
  unplaced: UnlistedWorkshop[];
  /** Day tab to open on. Resolved server-side so SSR and hydration agree. */
  initialDayIndex: number;
}

function toBoardWorkshop(w: PublicWorkshop): BoardWorkshop {
  return {
    id: w.id,
    title: w.title,
    durationMinutes: w.durationMinutes,
    category: w.category,
    level: w.level,
    capacity: w.capacity,
    color: w.color,
    instructorNames: w.instructors.map((i) => i.displayName),
    // A cancelled session stays on the grid, struck through (ruling 526).
    sessions: w.sessions.map((s) => ({ ...s, cancelled: isCancelledSession(s) })),
  };
}

export async function loadWorkshopSchedule(
  eventSlug: string,
  apiUrl: string,
): Promise<WorkshopScheduleData> {
  const [event, hoursSheet, workshops, venues, breaks] = await Promise.all([
    eventOrNotFound(eventSlug),
    eventOrNotFound(eventSlug).then((read) => fetchDayHours(read.id, apiUrl)),
    fetchWorkshops(eventSlug, apiUrl),
    fetchVenues(eventSlug, apiUrl),
    fetchWorkshopBreaks(eventSlug, apiUrl),
  ]);

  const tz = event.timezone || 'Europe/Paris';
  const href = (slug: string) => `/e/${eventSlug}/w/${encodeURIComponent(slug)}`;

  // Areas carry a sort_order; PostgREST embed order alone is not stable, and an
  // unstable order would reshuffle the grid's columns between requests.
  const workshopVenues = venues
    .filter((v) => v.hosts_workshop)
    .map((v) => ({
      id: v.id,
      name: v.name,
      venue_areas: [...(v.venue_areas ?? [])].sort(
        (a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0),
      ),
    }));
  const columns = buildAreaColumns(workshopVenues);
  const bands = buildColumnBands(columns);

  const boardWorkshops = workshops.map(toBoardWorkshop);
  const slugById = new Map(workshops.map((w) => [w.id, w.slug]));

  // Identical to the admin board's day derivation — that's what makes a break's
  // `dayIndex` point at the same day on both surfaces.
  const dayKeys = eachDay(
    (event.startDate || '').slice(0, 10),
    event.endDate ? event.endDate.slice(0, 10) : null,
  );
  // `eachDay` walks the event's DATE columns in UTC while sessions bucket by
  // their EVENT-zone day, so a far-east timezone can put a session on a day the
  // tabs don't list — and it would then render on no tab at all. Append the
  // strays at the END, leaving indices 0..n-1 (and therefore break dayIndex)
  // untouched.
  // Every session counts: a Workshop may run several (ruling 515).
  const starts = workshops.flatMap((w) =>
    w.sessions.flatMap((s) => (s.startsAt ? [s.startsAt] : [])),
  );
  for (const startsAt of starts) {
    const key = zonedDay(startsAt, tz);
    if (key && !dayKeys.includes(key)) dayKeys.push(key);
  }

  const startHours = dayKeys.map((dayKey, index) =>
    deriveStartHour(
      // Those the grid draws: one with no column is in the lists beside it.
      buildWorkshopSessionBlocks(boardWorkshops, columns, dayKey, tz).map((b) => b.startsAt),
      breaks.filter((b) => b.dayIndex === index).map((b) => b.startTime),
      tz,
      calendarHours(hoursSheet, index).firstHour,
    ),
  );

  const blocks: WorkshopGridBlock[] = [];
  dayKeys.forEach((dayKey, dayIndex) => {
    for (const block of buildWorkshopSessionBlocks(
      boardWorkshops,
      columns,
      dayKey,
      tz,
      startHours[dayIndex],
    )) {
      const slug = slugById.get(block.workshopId);
      if (!slug) continue;
      blocks.push({ ...block, dayIndex, href: href(slug) });
    }
  });

  const days: WorkshopGridDay[] = dayKeys.map((dayKey, index) => {
    const startHour = startHours[index]!;
    const endSlot = computeGridEndSlot({
      blockEndSlots: blocks.filter((b) => b.dayIndex === index).map((b) => b.endSlot),
      breakEndSlots: breaks
        .filter((b) => b.dayIndex === index)
        .map((b) => hhmmToSlot(b.endTime, startHour)),
      dayEndHHMM: null,
      startHour,
      openUntil: calendarHours(hoursSheet, index).end,
    });
    return { index, dayKey, startHour, endSlot };
  });

  // A Workshop with no session, and each session the grid cannot place.
  const unlisted = [
    ...boardWorkshops
      .filter((w) => w.sessions.length === 0)
      .map((w) => ({ w, key: w.id, startsAt: null, cancelled: false })),
    ...unplacedSessions(boardWorkshops, columns).map(({ workshop, session }) => ({
      w: workshop,
      key: session.id,
      startsAt: session.startsAt,
      cancelled: session.cancelled === true,
    })),
  ];
  const undated: UnlistedWorkshop[] = [];
  const unplaced: UnlistedWorkshop[] = [];
  for (const { w, key, startsAt, cancelled } of unlisted) {
    const slug = slugById.get(w.id);
    if (!slug) continue;
    const row: UnlistedWorkshop = {
      key,
      id: w.id,
      title: w.title,
      color: w.color ?? null,
      category: w.category ?? null,
      level: w.level ?? null,
      instructorNames: w.instructorNames ?? [],
      startsAt,
      href: href(slug),
      cancelled,
    };
    // No time at all vs. timed-but-homeless: two different things to tell a
    // spectator, so they get two different headings.
    (startsAt === null ? undated : unplaced).push(row);
  }

  const todayKey = zonedDay(new Date().toISOString(), tz);
  const todayIndex = dayKeys.indexOf(todayKey ?? '');

  return {
    tz,
    days,
    columns,
    bands,
    blocks,
    breaks,
    undated,
    unplaced,
    initialDayIndex: todayIndex >= 0 ? todayIndex : 0,
  };
}
