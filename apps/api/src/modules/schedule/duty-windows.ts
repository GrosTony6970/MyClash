import { type Logger } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { hullMs, matchWindowMs } from '@myclash/schedule-core';
import { resolveMatchLengths } from './match-lengths';
import { resolveNextBoutEnds } from './next-bout-end';
import { plannedEndIso, plannedLengthOf } from './planned-length';
import { databaseFailed } from '../../common/database-failed';

/**
 * When a referee duty happens, worked out from the Matches it covers (ADR-017).
 *
 * A duty used to carry its own `starts_at` / `ends_at`, written by the referee
 * board when the organiser saved and never touched again, so it went stale the
 * moment a bout moved or the planner's length changed (dropped by 0198). Every
 * reader now asks here: a duty on one Match is that Match's planned window; a
 * duty on a Pool runs from the Pool's earliest placed Match to the planned end
 * of its last — the same start and end the referee board shows for a Pool or a
 * single bout (`assignment-board.service.ts`, `board-unit-ends.ts`). A crew on a
 * Swiss round or bracket tier is stored one duty per Match, so it reads per
 * Match here, where the board spans the round.
 *
 * Plain functions taking `db`, like `match-lengths.ts`, and for the same
 * reasons: no module edge, and no authorization — every caller decides who may
 * read before it calls.
 */

/** A duty as `referee_assignments` stores its scope. */
export interface DutyRef {
  id: string;
  /** The duty's own `match_id`. When set, the duty covers that Match alone. */
  matchId: string | null;
  /**
   * The duty's own `pool_id` — never the Pool a Match-scoped duty's Match sits
   * in, which would stretch one bout's duty over the whole Pool.
   */
  poolId: string | null;
}

/** A duty's times as ISO strings; null where nothing is placed or known. */
export interface DutyWindow {
  startsAt: string | null;
  endsAt: string | null;
}

interface DutyMatch {
  id: string;
  poolId: string | null;
  /** The piste, for the next-bout fallback when no length can be read. */
  liceId: string | null;
  phaseId: string;
  scheduledAt: string | null;
  plannedDurationOverrideMinutes: number | null;
  /** Read for a fighter's block only, whose span skips a `voided` row (a replayed slot keeps one). */
  status?: string;
  /** Read for a fighter's block only, with `status`: whether her team is out (ruling 1275). */
  teams?: BoutTeams;
}

/** A bout's two teams and its result; null on a side that is no team, or with no winner. */
export interface BoutTeams {
  red: string | null;
  blue: string | null;
  winner: string | null;
  endReason: string | null;
}

const MATCH_COLUMNS =
  'id, pool_id, lice_id, phase_id, scheduled_at, planned_duration_override_minutes';

/**
 * A fighter's block (a Pool, a bracket or Swiss phase) also reads each Match's status: a `voided`
 * row sits beside the live one; and its teams and result: a member is out of a bracket when her
 * team is (ruling 1275). A duty keeps `MATCH_COLUMNS` and today's hull, voided rows included: a
 * referee's duty is not a person busy as a Fighter.
 */
const PHASE_MATCH_COLUMNS = `${MATCH_COLUMNS}, status, red_team_id, blue_team_id, winner_team_id, end_reason`;

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/**
 * PostgREST puts `.in()` values in the URL; keep each request well under any
 * limit. A referee on Swiss or bracket crews holds one duty per Match, so one
 * person's list across every Event can pass it.
 */
const IN_CHUNK = 200;

async function readMatches(
  db: SupabaseClient,
  column: 'id' | 'pool_id' | 'phase_id',
  values: readonly string[],
  columns: string = MATCH_COLUMNS,
): Promise<DutyMatch[]> {
  const chunks: string[][] = [];
  for (let i = 0; i < values.length; i += IN_CHUNK) chunks.push(values.slice(i, i + IN_CHUNK));
  const pages = await Promise.all(
    chunks.map(async (chunk) => {
      const { data, error } = await db.from('matches').select(columns).in(column, chunk);
      if (error) throw databaseFailed('the read of matches', error);
      return (data ?? []) as unknown as Array<{
        id: string;
        pool_id: string | null;
        lice_id: string | null;
        phase_id: string;
        scheduled_at: string | null;
        planned_duration_override_minutes: number | null;
        status?: string;
        red_team_id?: string | null;
        blue_team_id?: string | null;
        winner_team_id?: string | null;
        end_reason?: string | null;
      }>;
    }),
  );
  return pages.flat().map((row) => ({
    id: row.id,
    poolId: row.pool_id,
    liceId: row.lice_id,
    phaseId: row.phase_id,
    scheduledAt: row.scheduled_at,
    plannedDurationOverrideMinutes: row.planned_duration_override_minutes,
    // `PHASE_MATCH_COLUMNS` reads the status and the teams together.
    ...(row.status !== undefined && {
      status: row.status,
      teams: {
        red: row.red_team_id ?? null,
        blue: row.blue_team_id ?? null,
        winner: row.winner_team_id ?? null,
        endReason: row.end_reason ?? null,
      },
    }),
  }));
}

/**
 * The Matches each duty covers, keyed by duty id: its own Match when it names
 * one, else every Match of its own Pool. A duty with neither (a Lice-scoped row,
 * which nothing writes) covers none. Two reads at most, run together.
 */
async function readDutyMatches(
  db: SupabaseClient,
  duties: readonly DutyRef[],
): Promise<Map<string, DutyMatch[]>> {
  const matchIds = [...new Set(duties.flatMap((duty) => (duty.matchId ? [duty.matchId] : [])))];
  const poolIds = [
    ...new Set(duties.flatMap((duty) => (!duty.matchId && duty.poolId ? [duty.poolId] : []))),
  ];
  const [byId, byPool] = await Promise.all([
    readMatches(db, 'id', matchIds),
    readMatches(db, 'pool_id', poolIds),
  ]);
  return new Map(
    duties.map((duty) => [
      duty.id,
      duty.matchId
        ? byId.filter((match) => match.id === duty.matchId)
        : byPool.filter((match) => match.poolId === duty.poolId),
    ]),
  );
}

/** The earliest placed Match's start, compared as an instant. Null when none is placed. */
function earliestStartIso(matches: readonly DutyMatch[]): string | null {
  let earliest: number | null = null;
  for (const match of matches) {
    if (match.scheduledAt === null) continue;
    const ms = Date.parse(match.scheduledAt);
    if (earliest === null || ms < earliest) earliest = ms;
  }
  return earliest === null ? null : new Date(earliest).toISOString();
}

/**
 * When each duty starts, keyed by duty id: the earliest placed Match it covers, null when none
 * is placed. Needs no length, so a reminder can be timed even when the Event's sheet cannot be
 * read. One read per 200 Matches and per 200 Pools, not per duty; a failed read throws.
 */
export async function readDutyStarts(
  db: SupabaseClient,
  duties: readonly DutyRef[],
): Promise<Map<string, string | null>> {
  const matches = await readDutyMatches(db, duties);
  return new Map(duties.map((duty) => [duty.id, earliestStartIso(matches.get(duty.id) ?? [])]));
}

/** How one Event's placed Matches end: by planned length, or at their next bout. */
type Ends = { lengths: Map<string, number> } | { nextBout: Map<string, string | null> };

/**
 * How one Event's placed Matches end: by their planned lengths, from that Event's
 * sheet — or, when those cannot be resolved, at the next bout on their piste,
 * a fallback only (`next-bout-end.ts`). The lost lengths are logged with the
 * Event, naming `what` they cost.
 */
async function eventEnds(
  db: SupabaseClient,
  logger: Pick<Logger, 'warn'>,
  eventId: string,
  matches: readonly DutyMatch[],
  what: string,
): Promise<Ends> {
  const placed = new Map<string, DutyMatch>();
  for (const match of matches) if (match.scheduledAt !== null) placed.set(match.id, match);
  try {
    return { lengths: await resolveMatchLengths(db, eventId, [...placed.values()]) };
  } catch (err) {
    logger.warn(
      `Planned lengths unreadable for event ${eventId}; ${what} end at the next bout, where one follows: ${messageOf(err)}`,
    );
    return { nextBout: await resolveNextBoutEnds(db, logger, eventId, [...placed.values()]) };
  }
}

/**
 * The end of the placed Matches' hull when each ends at its next bout — only when
 * EVERY one has such an end: a Match whose end is unknown may be the one that
 * runs last.
 */
function nextBoutEndIso(
  timed: readonly DutyMatch[],
  nextBout: ReadonlyMap<string, string | null>,
): string | null {
  const windows = timed.flatMap((match) => {
    const end = nextBout.get(match.id);
    return match.scheduledAt !== null && end
      ? [{ startMs: Date.parse(match.scheduledAt), endMs: Date.parse(end) }]
      : [];
  });
  if (windows.length < timed.length) return null;
  const hull = hullMs(windows);
  return hull ? new Date(hull.endMs).toISOString() : null;
}

function dutyWindow(matches: readonly DutyMatch[], ends: Ends): DutyWindow {
  const timed = matches.filter((match) => match.scheduledAt !== null);
  return {
    startsAt: earliestStartIso(matches),
    endsAt:
      'lengths' in ends
        ? plannedEndIso(
            timed.map((match) => ({
              scheduledAt: match.scheduledAt,
              durationMinutes: plannedLengthOf(ends.lengths, match.id),
            })),
          )
        : nextBoutEndIso(timed, ends.nextBout),
  };
}

/**
 * Each duty's start and end, keyed by duty id — an entry for every duty, for a
 * page that must render whatever happens here.
 *
 * Lengths are resolved once per Event, and each Event on its own: a sheet that
 * cannot be read (a stored value the schema refuses throws, by design) costs
 * that Event's duties their planned END and nothing else — they end at the next
 * bout instead, where every Match they cover has one. Their start needs no
 * length. When the Matches themselves cannot be read, every duty is untimed.
 * Both are logged with the Events concerned; neither throws.
 */
export async function resolveDutyWindows(
  db: SupabaseClient,
  logger: Pick<Logger, 'warn'>,
  duties: ReadonlyArray<DutyRef & { eventId: string }>,
): Promise<Map<string, DutyWindow>> {
  const eventIds = [...new Set(duties.map((duty) => duty.eventId))];
  let matchesByDuty: Map<string, DutyMatch[]>;
  try {
    matchesByDuty = await readDutyMatches(db, duties);
  } catch (err) {
    logger.warn(
      `Referee duty times unreadable for event ${eventIds.join(', ')}; every duty is untimed: ${messageOf(err)}`,
    );
    return new Map(duties.map((duty) => [duty.id, { startsAt: null, endsAt: null }]));
  }

  const windows = new Map<string, DutyWindow>();
  await Promise.all(
    eventIds.map(async (eventId) => {
      const own = duties.filter((duty) => duty.eventId === eventId);
      const ends = await eventEnds(
        db,
        logger,
        eventId,
        own.flatMap((duty) => matchesByDuty.get(duty.id) ?? []),
        'its referee duties',
      );
      for (const duty of own) {
        windows.set(duty.id, dutyWindow(matchesByDuty.get(duty.id) ?? [], ends));
      }
    }),
  );
  return windows;
}

/** One bout of a fighter's block, whoever fights it, with the window its span is built from. */
export interface BlockBoutWindow {
  id: string;
  poolId: string | null;
  phaseId: string;
  status: string;
  /** Its start; null when it is not placed. */
  startMs: number | null;
  /** Its planned end, or its next bout when the sheet cannot be read; null when neither is known. */
  endMs: number | null;
  /** Its teams and result: when a member's team is out of a bracket (ruling 1275). */
  teams: BoutTeams;
}

/** A placed Match's planned end, or where its next bout ends it; null when unplaced or unknown. */
function boutEndMs(match: DutyMatch, ends: Ends): number | null {
  if (match.scheduledAt === null) return null;
  if ('lengths' in ends) {
    return matchWindowMs(match.scheduledAt, plannedLengthOf(ends.lengths, match.id)).endMs;
  }
  const next = ends.nextBout.get(match.id);
  return next ? Date.parse(next) : null;
}

function boutWindows(
  matches: ReadonlyArray<DutyMatch & { status: string; teams: BoutTeams }>,
  ends: Ends,
): BlockBoutWindow[] {
  return matches.map((match) => ({
    id: match.id,
    poolId: match.poolId,
    phaseId: match.phaseId,
    status: match.status,
    startMs: match.scheduledAt === null ? null : Date.parse(match.scheduledAt),
    endMs: boutEndMs(match, ends),
    teams: match.teams,
  }));
}

/**
 * Every bout of these Pools or phases, whoever fights it, each with its window: its planned end,
 * or — when the Event's sheet cannot be read — its next bout (`eventEnds`). The person page builds
 * each block's span from them (`blockSpans`, `@myclash/schedule-core`), which skips a `voided` row
 * (a replayed slot keeps one beside its live Match). A bracket's Matches all exist from its
 * generation, placed before their fighters are known, so its span reaches the Final.
 *
 * One Event: a fighter's schedule is read per Event. No id reads nothing: the read is chunked,
 * and no chunk means no request. A failed read throws (ruling 1138): read as "no bout", the
 * fighter's whole Pool or bracket would look free.
 */
async function readBlockBouts(
  db: SupabaseClient,
  logger: Pick<Logger, 'warn'>,
  eventId: string,
  column: 'pool_id' | 'phase_id',
  ids: readonly string[],
): Promise<BlockBoutWindow[]> {
  // The select carries `status` and the teams (PHASE_MATCH_COLUMNS), so every row has them.
  const matches = (await readMatches(db, column, ids, PHASE_MATCH_COLUMNS)) as Array<
    DutyMatch & { status: string; teams: BoutTeams }
  >;
  const what = column === 'pool_id' ? 'its Pool spans' : 'its bracket and Swiss spans';
  return boutWindows(matches, await eventEnds(db, logger, eventId, matches, what));
}

/**
 * Every bout of a fighter's Pools (`readBlockBouts`). A fighter is busy for their whole Pool, not
 * only their own bouts (operator, 2026-09-17) — the reason a referee on a Pool is on the Lice
 * between its Matches.
 */
export function resolvePoolBouts(
  db: SupabaseClient,
  logger: Pick<Logger, 'warn'>,
  eventId: string,
  poolIds: readonly string[],
): Promise<BlockBoutWindow[]> {
  return readBlockBouts(db, logger, eventId, 'pool_id', poolIds);
}

/**
 * Every bout of a fighter's bracket and Swiss phases (`readBlockBouts`): a fighter is busy for the
 * whole phase, as for a Pool (operator, 2026-11-23), a bracket until they are out.
 */
export function resolvePhaseBouts(
  db: SupabaseClient,
  logger: Pick<Logger, 'warn'>,
  eventId: string,
  phaseIds: readonly string[],
): Promise<BlockBoutWindow[]> {
  return readBlockBouts(db, logger, eventId, 'phase_id', phaseIds);
}
