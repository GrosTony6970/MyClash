/**
 * Server-only loader for the public tournament-schedule timeline grid.
 *
 * Fetches the event's matches (/schedule), lices (/lices) and programme bars
 * (/programme) from the internal API, builds the per-pool / per-round BLOCK
 * model with the shared @myclash/schedule-core logic, and returns a compact,
 * PII-FREE projection for the client grid. Fighter names and registration ids
 * never leave the server — a block only needs its label, span, times and count.
 *
 * Uses `fetch` with `cache: 'no-store'` (mirrors home/_lib/public-event-data).
 */

import { requestLoginHeader } from '@/lib/login-cookie';
import { readFailed } from '@/lib/page-reads';
import { zonedDay } from '@myclash/time';
import {
  buildScheduleBlocks,
  calendarHours,
  computeGridEndSlot,
  eachDay,
  hhmmToSlot,
  isoToSlot,
  type BlockMatchInput,
} from '@myclash/schedule-core';
import { eventOrNotFound } from '../../../_lib/event-or-not-found';
import { fetchDayHours } from '../../_lib/fetch-day-hours';
import { breakEndSlot, firstHourOf } from './timetable-axis';
import { blockName, type BlockNameKind } from '@myclash/types/programme-names';

/** Raw /schedule row (subset we consume — see api ScheduleGridMatch). */
interface RawMatch {
  id: string;
  liceId: string | null;
  scheduledAt: string | null;
  poolId: string | null;
  poolName: string | null;
  roundCode?: string;
  phaseType: string | null;
  tournamentName: string | null;
  tournamentColor: string | null;
  tournamentSlug: string | null;
  durationMinutes: number;
  status?: string;
  /** The bout's Tournament and pool round: a bout-built block finds its programme part by them. */
  tournamentId?: string | null;
  poolRound?: number | null;
}

/** Raw /lices row (snake_case columns + venues embed — no camelCase interceptor). */
interface RawLice {
  id: string;
  name: string;
  sort_order: number | null;
  venues: { id: string; name: string } | null;
}

/** Raw /programme row (camelCase ProgrammeBlock). */
interface RawProgrammeBlock {
  id: string;
  dayIndex: number;
  blockType: 'admin' | 'competition' | 'workshop' | 'break';
  /** Typed, or null: named here, in the visitor's language (S4, ruling 85). */
  label: string | null;
  nameKind?: BlockNameKind | null;
  startTime: string;
  endTime: string;
  colorHex: string | null;
  competitionId?: string | null;
  competitionPhase?: 'pool' | 'swiss' | 'bracket' | 'finals' | null;
  competitionRound?: number;
  /** Its Tournament's pool rounds: round 1 of two says "round 1" (`blockName`). */
  competitionRounds?: number;
  competitionName?: string | null;
  /** Its part is not drawn yet (S4, ruling 75). */
  estimated?: boolean;
}

export interface GridDay {
  index: number;
  /** YYYY-MM-DD in the event timezone — the axis anchor key for this day. */
  dayKey: string;
}

export interface GridLice {
  id: string;
  name: string;
  venues: { id: string; name: string } | null;
}

export interface GridBlock {
  key: string;
  dayIndex: number;
  liceIds: string[];
  label: string;
  tournamentName: string | null;
  tournamentColor: string | null;
  tournamentSlug: string | null;
  kind: 'pool' | 'bracket' | 'other';
  startIso: string;
  endIso: string;
  matchCount: number;
  /** A prepared, undrawn pool round's bouts: its time is an estimate (ruling 75). */
  estimated: boolean;
}

/**
 * A competition block of a part with no bouts yet (S4, ruling 75): drawn from the programme block
 * itself, across every column like a break, its Tournament's colour when the page knows it.
 */
export interface GridEstimate {
  id: string;
  dayIndex: number;
  label: string;
  tournamentColor: string | null;
  startSlot: number;
  span: number;
  startTime: string;
  endTime: string;
}

export interface GridBreak {
  id: string;
  dayIndex: number;
  label: string;
  startSlot: number;
  span: number;
  startTime: string;
  endTime: string;
  /** 'admin' | 'break' — selects the default accent when there's no colorHex. */
  kind: string;
  /** Organiser-chosen "#rrggbb"; null = DEFAULT_BLOCK_ACCENT for the kind. */
  colorHex: string | null;
}

export interface GridTournament {
  name: string;
  color: string | null;
  slug: string | null;
}

export interface TournamentScheduleData {
  tz: string;
  days: GridDay[];
  lices: GridLice[];
  blocks: GridBlock[];
  breaks: GridBreak[];
  estimates: GridEstimate[];
  /** The hour of slot 0 of each day, indexed by dayIndex. */
  startHourByDay: number[];
  /** Vertical extent (slot index) per day, indexed by dayIndex. */
  gridEndByDay: number[];
  /** Distinct tournaments present in the schedule — for the color legend. */
  tournaments: GridTournament[];
  /** Day tab to open on — today if the event is running, else the first day.
   *  Resolved server-side so SSR and hydration agree (no client `Date`). */
  initialDayIndex: number;
}

async function fetchJson<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url, { cache: 'no-store', headers: await requestLoginHeader() });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as T;
  } catch {
    readFailed();
    return null;
  }
}

/**
 * `roundName` names a round block in the visitor's language ("R16" → "Huitièmes de finale");
 * `t`, the visitor's translator, names a programme block (ruling 85).
 */
export async function loadTournamentSchedule(
  eventSlug: string,
  apiUrl: string,
  roundName: (token: string) => string,
  t: (key: string, values?: Record<string, string | number>) => string,
): Promise<TournamentScheduleData> {
  const event = await eventOrNotFound(eventSlug);
  const tz = event.timezone || 'Europe/Paris';

  const base = `${apiUrl}/api/v1/events/${event.id}`;
  const [matches, licesRaw, programme, hoursSheet] = await Promise.all([
    fetchJson<RawMatch[]>(`${base}/schedule`),
    fetchJson<RawLice[]>(`${base}/lices`),
    fetchJson<RawProgrammeBlock[]>(`${base}/programme`),
    fetchDayHours(event.id, apiUrl),
  ]);

  const lices: GridLice[] = [...(licesRaw ?? [])]
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
    .map((l) => ({ id: l.id, name: l.name, venues: l.venues ?? null }));

  const days: GridDay[] = eachDay(
    (event.startDate || '').slice(0, 10),
    event.endDate ? event.endDate.slice(0, 10) : null,
  ).map((dayKey, index) => ({ index, dayKey }));

  // The hours of each day (ruling 1878): the timetable shows them, and more only for something outside.
  const startHourByDay = days.map((day) => {
    const opens = calendarHours(hoursSheet, day.index).firstHour;
    return firstHourOf(day, opens, matches ?? [], programme ?? [], tz);
  });

  // tournamentName → identity (color + slug) for block tint + linking. Names
  // are unique within an event; slug/color come off the match projection.
  const tournamentByName = new Map<string, GridTournament>();
  for (const m of matches ?? []) {
    if (m.tournamentName && !tournamentByName.has(m.tournamentName)) {
      tournamentByName.set(m.tournamentName, {
        name: m.tournamentName,
        color: m.tournamentColor ?? null,
        slug: m.tournamentSlug ?? null,
      });
    }
  }

  // The pool rounds whose programme block is estimated, and each bout by its id (case a).
  const estimatedRounds = estimatedPoolParts(programme ?? []);
  const matchById = new Map((matches ?? []).map((m) => [m.id, m]));

  // Blocks: per day, filter matches to that day (event-tz bucket → same key the
  // axis geometry uses), collapse into pool/round runs, strip PII.
  const blocks: GridBlock[] = [];
  for (const day of days) {
    const dayMatches = (matches ?? []).filter(
      (m) => m.scheduledAt && zonedDay(m.scheduledAt, tz) === day.dayKey,
    );
    const inputs: BlockMatchInput[] = dayMatches.map((m) => ({
      id: m.id,
      liceId: m.liceId,
      scheduledAt: m.scheduledAt,
      poolId: m.poolId,
      poolName: m.poolName,
      roundCode: m.roundCode,
      phaseType: m.phaseType,
      tournamentName: m.tournamentName,
      tournamentSlug: m.tournamentSlug ?? null,
      // PII deliberately dropped — the block view never shows fighters.
      redFighterName: null,
      blueFighterName: null,
      durationMinutes: m.durationMinutes,
      status: m.status,
    }));
    for (const b of buildScheduleBlocks(inputs, roundName)) {
      blocks.push({
        key: `${day.index}:${b.key}`,
        dayIndex: day.index,
        liceIds: b.liceIds,
        label: b.label,
        tournamentName: b.tournamentName,
        tournamentColor: b.tournamentName
          ? (tournamentByName.get(b.tournamentName)?.color ?? null)
          : null,
        tournamentSlug: b.tournamentSlug,
        kind: b.kind,
        startIso: b.startIso,
        endIso: b.endIso,
        matchCount: b.matchCount,
        estimated: estimatedRounds.has(partOfRun(b.matches, matchById) ?? ''),
      });
    }
  }

  // Break / ceremony bars (registration, gear check, referee meeting, lunch).
  // Bucketed by the programme block's own 0-based dayIndex.
  const breaks: GridBreak[] = [];
  for (const p of programme ?? []) {
    if (p.blockType !== 'admin' && p.blockType !== 'break') continue;
    const startHour = startHourByDay[p.dayIndex];
    if (startHour === undefined) continue;
    const startSlot = hhmmToSlot(p.startTime, startHour);
    const endSlot = breakEndSlot(p.endTime, startSlot, startHour);
    breaks.push({
      id: p.id,
      dayIndex: p.dayIndex,
      label: blockName(p, p.competitionName ?? null, t),
      startSlot,
      span: endSlot - startSlot,
      startTime: p.startTime,
      endTime: p.endTime,
      kind: p.blockType,
      colorHex: p.colorHex ?? null,
    });
  }

  const estimates = estimateBars(
    programme ?? [],
    startHourByDay,
    matches ?? [],
    tournamentByName,
    t,
  );

  // Per-day vertical extent from that day's block + break ends and the latest
  // programme end time.
  const gridEndByDay = days.map((day) => {
    const startHour = startHourByDay[day.index]!;
    const dayBlocks = blocks.filter((b) => b.dayIndex === day.index);
    const dayBreaks = breaks.filter((b) => b.dayIndex === day.index);
    const dayProgramme = (programme ?? []).filter((p) => p.dayIndex === day.index);
    const dayEndHHMM =
      dayProgramme.length > 0
        ? dayProgramme.reduce((max, p) => (p.endTime > max ? p.endTime : max), '00:00')
        : null;
    return computeGridEndSlot({
      blockEndSlots: dayBlocks.map((b) => isoToSlot(b.endIso, day.dayKey, tz, startHour)),
      breakEndSlots: [...dayBreaks, ...estimates.filter((e) => e.dayIndex === day.index)].map(
        (b) => b.startSlot + b.span,
      ),
      dayEndHHMM,
      startHour,
      openUntil: calendarHours(hoursSheet, day.index).end,
    });
  });

  // Open on today's tab when the event is running, else the first day.
  const todayKey = zonedDay(new Date().toISOString(), tz);
  const todayIndex = days.findIndex((d) => d.dayKey === todayKey);
  const initialDayIndex = todayIndex >= 0 ? todayIndex : 0;

  return {
    tz,
    days,
    lices,
    blocks,
    breaks,
    estimates,
    startHourByDay,
    gridEndByDay,
    tournaments: [...tournamentByName.values()],
    initialDayIndex,
  };
}

/** A pool round's key: its Tournament and its round. */
const poolPart = (tournamentId: string, round: number) => `${tournamentId}:pool:${round}`;

/** The pool rounds whose programme block is estimated (ruling 75). */
function estimatedPoolParts(programme: RawProgrammeBlock[]): Set<string> {
  return new Set(
    programme
      .filter((p) => p.estimated && p.competitionPhase === 'pool' && p.competitionId)
      .map((p) => poolPart(p.competitionId!, p.competitionRound ?? 1)),
  );
}

/** The pool round a bout-built block's bouts belong to; null for a bracket or Swiss run. */
function partOfRun(
  run: ReadonlyArray<{ id: string }>,
  matchById: ReadonlyMap<string, RawMatch>,
): string | null {
  const first = run.map((m) => matchById.get(m.id)).find((m) => m?.tournamentId && m.poolRound);
  return first ? poolPart(first.tournamentId!, first.poolRound!) : null;
}

/**
 * The estimated competition blocks no bout-built block shows (case b): a part with no bouts yet.
 * A prepared, undrawn round has placed bouts, so its bout-built block carries the mark instead, and
 * the part is never drawn twice.
 */
function estimateBars(
  programme: RawProgrammeBlock[],
  startHourByDay: readonly number[],
  matches: RawMatch[],
  tournamentByName: ReadonlyMap<string, GridTournament>,
  t: (key: string, values?: Record<string, string | number>) => string,
): GridEstimate[] {
  const placed = new Set(
    matches
      .filter((m) => m.liceId && m.scheduledAt && m.tournamentId && m.poolRound)
      .map((m) => poolPart(m.tournamentId!, m.poolRound!)),
  );
  return programme
    .filter((p) => p.blockType === 'competition' && p.estimated && p.competitionId)
    .filter((p) => startHourByDay[p.dayIndex] !== undefined)
    .filter(
      (p) =>
        p.competitionPhase !== 'pool' ||
        !placed.has(poolPart(p.competitionId!, p.competitionRound ?? 1)),
    )
    .map((p) => {
      const startHour = startHourByDay[p.dayIndex]!;
      const startSlot = hhmmToSlot(p.startTime, startHour);
      const endSlot = breakEndSlot(p.endTime, startSlot, startHour);
      const name = p.competitionName ?? null;
      return {
        id: p.id,
        dayIndex: p.dayIndex,
        label: blockName(p, name, t),
        tournamentColor: name ? (tournamentByName.get(name)?.color ?? null) : null,
        startSlot,
        span: endSlot - startSlot,
        startTime: p.startTime,
        endTime: p.endTime,
      };
    });
}
