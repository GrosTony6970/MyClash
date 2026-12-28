/**
 * Build the "block" model for the schedule board: collapse scheduled matches
 * into ONE block per pool / per bracket round. A run fanned across several
 * lices is a single block on those lice columns (`liceIds`; `adjacentRuns` cuts
 * its drawing where a column between them is not its own), sized to
 * its ACTUAL span — the hull of its matches' windows, earliest start → latest
 * end (ADR-017) — with the nested match details (code · start · lice ·
 * fighters) for the inline accordion + per-lice counts. The span is
 * deliberately NOT padded — pipelined rounds must touch, not overlap, so the
 * board matches the detailed grid.
 *
 * Every input carries its own `durationMinutes`; there is no fallback. A
 * length that is not a positive number throws (see `matchWindowMs`), on
 * purpose, rather than drawing a span nobody set. The throw lands during
 * render: the organiser's schedule page and the public schedule page both fall
 * to their error screen, naming no Match. It cannot fire today — the API sends
 * a positive length on every row — and keeping it that way is the planner
 * sheet's job once lengths come from it (ADR-018).
 *
 * Pure: no React, no I/O.
 */
import { parseBracketRound } from './bracket-round-group';
import { hullMs, matchWindowMs } from './match-window';

export interface BlockMatchInput {
  id: string;
  liceId: string | null;
  scheduledAt: string | null;
  poolId: string | null;
  poolName: string | null;
  roundCode?: string;
  phaseType: string | null;
  tournamentName: string | null;
  /** Tournament slug — carried onto the block so a read-only public grid can
   *  link a block to its tournament page. Optional; admin callers omit it. */
  tournamentSlug?: string | null;
  redFighterName: string | null;
  blueFighterName: string | null;
  /** Planned match length in minutes — the block ends at the latest of its matches' ends. */
  durationMinutes: number;
  /** 'scheduled' | 'running' | 'completed' — drives the block status accent. */
  status?: string;
}

export interface ScheduleBlockMatch {
  id: string;
  /** The lice this match sits on (a wide block holds matches from several lices). */
  liceId: string;
  code: string;
  startIso: string;
  durationMinutes: number;
  status?: string;
  redFighterName: string | null;
  blueFighterName: string | null;
}

export interface ScheduleBlock {
  key: string;
  /** Every lice this block occupies, side by side or not. Length 1 for a pool. */
  liceIds: string[];
  label: string;
  tournamentName: string | null;
  /** Tournament slug, or null — lets a read-only grid link the block to its tournament. */
  tournamentSlug: string | null;
  kind: 'pool' | 'bracket' | 'other';
  startIso: string;
  /** The latest end among its matches (the hull) — the run's true end, never padded. */
  endIso: string;
  matchCount: number;
  matches: ScheduleBlockMatch[];
}

/**
 * Columns, cut into groups that are side by side: `[first, last]` of each, left to right. A round on
 * pistes 1 and 3 is drawn as two pieces, so that piste 2, which it leaves free, looks free.
 */
export function adjacentRuns(columns: readonly number[]): Array<[first: number, last: number]> {
  const runs: Array<[number, number]> = [];
  for (const column of [...columns].sort((a, b) => a - b)) {
    const run = runs.at(-1);
    if (run && column <= run[1] + 1) run[1] = column;
    else runs.push([column, column]);
  }
  return runs;
}

/**
 * `roundName` names a bracket or Swiss round from its token ("R16" → "Huitièmes de finale"),
 * in the reader's language. Required: this package holds no words, and a default here
 * once put English on French schedules.
 */
export function buildScheduleBlocks(
  matches: BlockMatchInput[],
  roundName: (token: string) => string,
): ScheduleBlock[] {
  // Group scheduled matches by RUN: pool → pool id, bracket → round token,
  // else the match's own id (a standalone block). The lice is NOT part of the
  // key, so a run fanned across several lices is ONE block spanning them.
  const groups = new Map<
    string,
    { kind: ScheduleBlock['kind']; token: string | null; matches: BlockMatchInput[] }
  >();
  for (const m of matches) {
    if (!m.liceId || !m.scheduledAt) continue;
    let runKey: string;
    let kind: ScheduleBlock['kind'];
    let token: string | null = null;
    if (m.poolId) {
      runKey = `pool:${m.poolId}`;
      kind = 'pool';
    } else {
      token = parseBracketRound(m.roundCode)?.token ?? null;
      if (token) {
        runKey = `round:${m.tournamentName ?? ''}|${token}`;
        kind = 'bracket';
      } else {
        runKey = `solo:${m.id}`;
        kind = 'other';
      }
    }
    const groupKey = `${runKey}|${kind}`;
    const g = groups.get(groupKey) ?? { kind, token, matches: [] };
    g.matches.push(m);
    groups.set(groupKey, g);
  }

  const blocks: ScheduleBlock[] = [];
  for (const [groupKey, group] of groups) {
    const { kind, token } = group;
    const sorted = [...group.matches].sort((a, b) =>
      a.scheduledAt! < b.scheduledAt! ? -1 : a.scheduledAt! > b.scheduledAt! ? 1 : 0,
    );
    const first = sorted[0]!;
    // The run spans the hull of its matches' windows: earliest start to LATEST
    // END, which is not the last start's end when a longer bout sits earlier.
    // A group always holds at least one match, so the hull is never null.
    const hull = hullMs(sorted.map((m) => matchWindowMs(m.scheduledAt!, m.durationMinutes)))!;

    const label =
      kind === 'pool'
        ? (first.poolName ?? 'Pool')
        : token
          ? roundName(token)
          : (first.roundCode ?? first.id);

    // Distinct lices this run occupies, ordered for a deterministic span.
    const liceIds = [...new Set(sorted.map((m) => m.liceId!))].sort((a, b) =>
      a < b ? -1 : a > b ? 1 : 0,
    );

    blocks.push({
      key: groupKey,
      liceIds,
      label,
      tournamentName: first.tournamentName,
      tournamentSlug: first.tournamentSlug ?? null,
      kind,
      startIso: new Date(hull.startMs).toISOString(),
      endIso: new Date(hull.endMs).toISOString(),
      matchCount: sorted.length,
      matches: sorted.map((m) => ({
        id: m.id,
        liceId: m.liceId!,
        code: m.roundCode ?? m.id,
        startIso: m.scheduledAt!,
        durationMinutes: m.durationMinutes,
        status: m.status,
        redFighterName: m.redFighterName,
        blueFighterName: m.blueFighterName,
      })),
    });
  }

  return blocks.sort((a, b) => {
    const al = a.liceIds[0] ?? '';
    const bl = b.liceIds[0] ?? '';
    return al < bl ? -1 : al > bl ? 1 : a.startIso < b.startIso ? -1 : 1;
  });
}
