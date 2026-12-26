/**
 * apps/api/src/modules/schedule/match-scheduler.ts
 *
 * Match-to-Lice scheduler: assigns generated matches to Lices, breaking a Pool
 * once in the middle of its queue and balancing load across Lices.
 *
 * Pure scheduling logic — no DB access. The caller fetches data and persists results.
 *
 * Algorithm:
 *   1. Build a timeline per Lice (list of scheduled matches with start times).
 *   2. For each unscheduled match, find the earliest Lice slot where:
 *      - Neither fighter is still in an earlier bout (nobody fights twice at once).
 *      - Every bout that feeds it (a bracket) has ended.
 *      - The Lice is available (previous match has ended).
 *      - No bout that has started or was placed by hand holds the Lice or a side then: those are
 *        never moved.
 *   3. Assign to the Lice with the earliest available slot (greedy, balances load).
 *   4. Return all matches with scheduled_at timestamps.
 */

import { heldPlaces, placeUnits, type HeldWindow, type UnitPlace } from './held-windows';
import { boutsBeforeRest } from './lay-run';
import { groupBracketBranches } from '@myclash/rules/scheduling';
import { comparePoolBouts } from '@myclash/types/pool-bout-order';
import { sideKey } from '@myclash/types/side-key';

/**
 * A bout's two sides as the scheduler keys them: its side keys (ADR-022). A side not known yet (a
 * bracket placeholder waits for the winner of a bout still to fight) has a key of its own, so it
 * holds back no other bout. What such a bout does wait for is `SchedulerMatch.fedBy`.
 */
export function schedulerSides(bout: {
  id: string;
  red_registration_id: string | null;
  blue_registration_id: string | null;
  red_team_id: string | null;
  blue_team_id: string | null;
}): { redSideId: string; blueSideId: string } {
  return {
    redSideId: sideKey(bout.red_registration_id, bout.red_team_id) ?? `unknown:${bout.id}:red`,
    blueSideId: sideKey(bout.blue_registration_id, bout.blue_team_id) ?? `unknown:${bout.id}:blue`,
  };
}

export interface SchedulerMatch {
  id: string;
  /** The red side's key (`schedulerSides`): nobody is placed in two bouts at once. */
  redSideId: string;
  blueSideId: string;
  /** The Match's planned length in minutes, from the planner sheet (ADR-018). */
  estimatedDurationMinutes: number;
  /**
   * Optional pool grouping. When `poolAffinity === 'strict'` (default),
   * every match sharing a `poolId` lands on the same Lice. Bracket /
   * finals matches typically leave this unset.
   */
  poolId?: string | null;
  /**
   * Pool sort_order from the DB (0-indexed). Used together with the
   * lice's sort_order so pool i ends up on lice i — the operator's
   * mental model. Falls back to caller-defined insertion order when
   * unset (legacy behaviour).
   */
  poolSortOrder?: number | null;
  /**
   * Human-readable label like "M1", "M2", "M10". Iteration order
   * within a pool falls back to numeric parse of the trailing digit
   * group so the operator sees M1 → M2 → M3 (not the default string
   * sort that puts M10 before M2). Falls back to insertion order
   * when unset.
   */
  matchNumberLabel?: string | null;
  /**
   * Bracket-slot coordinates (single-elim) used by `poolAffinity:
   * 'bracket-branch'` to keep each quarter-final's sub-tree on one lice.
   * Round 1 = first round … maxRound = final; 0 = play-in.
   */
  bracketRound?: number | null;
  bracketPosition?: number | null;
  /** The final round (gold, bronze) of this bout's bracket, also when that round is not in this run.
   *  A run of final rounds alone stays on one Lice, one bout after the other. */
  lastRound?: number | null;
  /** Double-elim round split (`phases.config_json`). Present on double-elim
   *  matches so branch grouping spreads only the winners bracket. */
  wbRounds?: number | null;
  lbRounds?: number | null;
  /** The bouts whose winner or loser takes a side here (`feedersOf`): it starts after the last of
   *  them ends, on whatever piste. One that is not in this run counts when it is in `held`. */
  fedBy?: readonly string[];
}

export interface SchedulerLice {
  id: string;
  name: string;
  /** Sort order from the DB (0-indexed). The allocator assigns pool
   *  i to the lice with `sortOrder = i mod liceCount`. */
  sortOrder?: number | null;
}

export interface SchedulerOptions {
  /**
   * The rest break a Pool takes in the middle of each piste's queue, in minutes
   * — the sheet's rest for the Tournament being laid (ADR-018). Zero is no
   * break. A Swiss round and a bracket take none, whatever this says: a
   * fighter appears at most once in one.
   *
   * This used to be a rest after EVERY appearance, which left the piste idle
   * until each fighter was ready and spread a small Pool across the morning.
   * The operator replaced it with the one middle break (2026-09-17). What did
   * NOT go with it is the floor below: a fighter is never placed in two bouts
   * at once, whatever this is set to.
   */
  midRestMinutes: number;
  /** Start time for the schedule (ISO string, default: now) */
  startTime?: string;
  /** Gap between matches on the same Lice in minutes: the sheet's (ADR-018). */
  transitionMinutes: number;
  /**
   * Pool→Lice grouping rule. `'strict'` (default) keeps every match
   * sharing a `poolId` on the same Lice — fighters stay on one strip
   * for their entire pool. `'off'` falls back to per-match greedy
   * placement (the original bracket-friendly behaviour).
   */
  poolAffinity?: 'strict' | 'off' | 'bracket-branch';
  /**
   * Seed for when each lice is first free (ISO) — e.g. the existing occupants
   * on a re-fan. Lices absent here start at `startTime`. Lets a group land
   * AFTER what's already on those lices instead of overlapping.
   */
  liceBusyUntil?: Record<string, string>;
  /** The bouts that have started or were placed by hand, of this run or not. They are never laid, and nothing is laid
   *  over them. One of this run still counts in its Pool or bracket: the bouts that wait keep
   *  their piste, their order and the Pool's rest. */
  held?: readonly HeldWindow[];
}

export interface ScheduledMatch {
  matchId: string;
  liceId: string;
  scheduledAt: string; // ISO string
  estimatedEndAt: string; // ISO string
}

export interface ScheduleResult {
  scheduledMatches: ScheduledMatch[];
  /** Load per Lice: { liceId → matchCount } */
  liceLoad: Record<string, number>;
  /** Max load imbalance as a percentage (0 = perfectly balanced) */
  imbalancePercent: number;
  /** Any matches that could not be scheduled (should be empty) */
  unscheduled: string[];
}

// ── Scheduler ─────────────────────────────────────────────────────────────────

export function scheduleMatches(
  matches: SchedulerMatch[],
  lices: SchedulerLice[],
  options: SchedulerOptions,
): ScheduleResult {
  if (lices.length === 0) throw new Error('At least one Lice is required');
  if (matches.length === 0) {
    return { scheduledMatches: [], liceLoad: {}, imbalancePercent: 0, unscheduled: [] };
  }

  const midRest = options.midRestMinutes * 60_000; // ms
  const transition = options.transitionMinutes * 60_000; // ms
  const startTime = options.startTime ? new Date(options.startTime).getTime() : Date.now();
  const poolAffinity = options.poolAffinity ?? 'strict';

  // Track when each Lice is next free (ms timestamp)
  const liceNextFree: Record<string, number> = {};
  for (const lice of lices) {
    const busy = options.liceBusyUntil?.[lice.id];
    liceNextFree[lice.id] = busy ? Math.max(startTime, new Date(busy).getTime()) : startTime;
  }

  // Track when each fighter is next available (ms timestamp)
  const fighterNextFree: Record<string, number> = {};

  const scheduledMatches: ScheduledMatch[] = [];
  const unscheduled: string[] = [];

  // Group input into "units" that must land on a single Lice together.
  // With strict affinity, matches sharing a poolId form one unit;
  // matches without a poolId stay as single-match units.
  // With affinity off, every match is its own unit (legacy behaviour).
  type Unit = { poolId: string | null; sortOrder: number; matches: SchedulerMatch[] };
  const units: Unit[] = [];

  if (poolAffinity === 'strict') {
    const byPool = new Map<string, SchedulerMatch[]>();
    for (const m of matches) {
      if (m.poolId) {
        const arr = byPool.get(m.poolId) ?? [];
        arr.push(m);
        byPool.set(m.poolId, arr);
      } else {
        // Unpooled (bracket / finals) matches stay as single-match
        // units. They run after all pools — high sort order sentinel
        // sinks them past every real pool.
        units.push({ poolId: null, sortOrder: Number.POSITIVE_INFINITY, matches: [m] });
      }
    }
    for (const [poolId, ms] of byPool) {
      const sortOrder = ms.find((m) => m.poolSortOrder != null)?.poolSortOrder ?? 0;
      units.push({ poolId, sortOrder, matches: ms });
    }
    // Pools land on lices in operator-visible order: Pool 1 → Lice 1,
    // Pool 2 → Lice 2, … (modulo wrap when pools > lices). Stable
    // sort: ties on sortOrder fall back to poolId for determinism.
    units.sort((a, b) => {
      if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
      return (a.poolId ?? '').localeCompare(b.poolId ?? '');
    });
  } else if (poolAffinity === 'bracket-branch') {
    // Each quarter-final's sub-tree → one unit (one lice); semis/final converge
    // onto the last anchor's lice so they run after that sub-tree.
    const byId = new Map(matches.map((m) => [m.id, m]));
    const toUnit = (ids: string[]): SchedulerMatch[] =>
      ids.map((id) => byId.get(id)).filter((m): m is SchedulerMatch => !!m);
    // All matches in one block share a phase, so the first match carrying the
    // split defines the bracket's shape.
    const shaped = matches.find((m) => m.wbRounds != null && m.lbRounds != null);
    const finalsOnly = matches.every((m) => m.lastRound != null && m.bracketRound === m.lastRound);
    const lastRounds = matches.flatMap((m) => m.lastRound ?? []);
    const branchUnits = groupBracketBranches(
      matches
        .filter((m) => m.bracketRound != null && m.bracketPosition != null)
        .map((m) => ({ matchId: m.id, round: m.bracketRound!, position: m.bracketPosition! })),
      finalsOnly ? 1 : lices.length,
      {
        wbRounds: shaped?.wbRounds ?? null,
        lbRounds: shaped?.lbRounds ?? null,
        lastRound: lastRounds.length > 0 ? Math.max(...lastRounds) : null,
      },
    ).units;
    const anchorUnits = branchUnits.filter((u) => u.kind === 'anchor');
    const convergeUnit = branchUnits.find((u) => u.kind === 'converge');
    const built = anchorUnits.map((u, i) => ({
      poolId: null,
      sortOrder: i,
      matches: toUnit(u.matchIds),
    }));
    if (convergeUnit) {
      const tail = toUnit(convergeUnit.matchIds);
      if (built.length > 0) built[built.length - 1]!.matches.push(...tail);
      else built.push({ poolId: null, sortOrder: 0, matches: tail });
    }
    units.push(...built);
    // Matches without bracket coords (defensive) run last on a spare lice.
    for (const m of matches) {
      if (m.bracketRound == null || m.bracketPosition == null) {
        units.push({ poolId: null, sortOrder: Number.POSITIVE_INFINITY, matches: [m] });
      }
    }
  } else {
    for (const m of matches) units.push({ poolId: null, sortOrder: 0, matches: [m] });
  }

  // Pre-sort lices by sortOrder so index assignment matches what the
  // operator sees in the FE (Lice 1 first). Stable on ties.
  const liceByIndex = [...lices].sort((a, b) => {
    const sa = a.sortOrder ?? 0;
    const sb = b.sortOrder ?? 0;
    return sa - sb;
  });

  // Unit index → piste index, wrapping so surplus Pools queue on top of earlier pistes, but for a
  // Pool that has begun (`placeUnits`).
  const held = heldPlaces(matches, options.held ?? [], transition);
  const places = placeUnits(
    units,
    liceByIndex.map((l) => l.id),
    held,
    startTime,
    transition,
  );

  // Every bout with its piste, in the order they are placed.
  const queue: Array<UnitPlace & { match: SchedulerMatch; restAfter: boolean }> = [];
  for (const [unitIdx, unit] of units.entries()) {
    // Schedule every match in this unit sequentially on the assigned
    // Lice — iterating in numeric label order, which is the order the draw
    // put them in and the order the break is measured against.
    // Bracket-branch units are already ordered by (round, position);
    // re-sorting by label would scramble rounds, so keep their order.
    const orderedMatches =
      poolAffinity === 'bracket-branch'
        ? unit.matches
        : [...unit.matches].sort((a, b) =>
            comparePoolBouts(a.matchNumberLabel, b.matchNumberLabel),
          );

    // Only a Pool breaks, and only in the middle of its own queue.
    // A bout placed by hand is not in that queue: it can be hours away from the others.
    const inQueue = orderedMatches.filter((m) => !held.byMatch.get(m.id)?.pinned);
    const boutsBefore = unit.poolId != null ? boutsBeforeRest(inQueue.length) : 0;
    const lastBeforeRest = inQueue[boutsBefore - 1];
    orderedMatches.forEach((match) =>
      queue.push({ ...places[unitIdx]!, match, restAfter: match === lastBeforeRest }),
    );
  }

  // A bout waits for its feeders, so they are placed first. A bracket is placed round by round: a
  // play-in can sit on a later piste than the bout it feeds. Each piste keeps its own order.
  if (poolAffinity === 'bracket-branch') {
    const roundOf = (m: SchedulerMatch) => m.bracketRound ?? Number.MAX_SAFE_INTEGER;
    queue.sort((a, b) => roundOf(a.match) - roundOf(b.match));
  }

  const endOf = new Map<string, number>();
  // The bouts and the sides that come after a bout placed by hand: they can be hours later, so they
  // hold their own time, and the others go on before them.
  const behindPin = new Set<string>();
  // The Pools that have begun come first, each on a clock of its own: it goes on after its last
  // started bout, which can be hours later. The others are then laid around it, before it too.
  for (const { match, liceId, notBefore, begun, restAfter } of [
    ...queue.filter((entry) => entry.begun),
    ...queue.filter((entry) => !entry.begun),
  ]) {
    const clock = begun ? match.poolId! : liceId;
    const rest = restAfter ? midRest : 0;
    const window = held.byMatch.get(match.id);
    if (window) {
      // Not laid. What comes after it for its sides, and in its Pool, comes after it still.
      const { endMs } = window;
      endOf.set(match.id, endMs);
      // One placed by hand holds back nothing in its Pool: the others go before it or after it.
      if (window.pinned && match.poolId) continue;
      if (window.pinned)
        [match.id, match.redSideId, match.blueSideId].forEach((k) => behindPin.add(k));
      for (const side of [match.redSideId, match.blueSideId]) {
        fighterNextFree[side] = Math.max(fighterNextFree[side] ?? startTime, endMs);
      }
      if (begun) {
        const next = endMs + transition + rest;
        liceNextFree[clock] = Math.max(liceNextFree[clock] ?? startTime, next);
        held.hold(liceId, { startMs: endMs, endMs: next });
      }
      continue;
    }
    // Nobody fights twice at once: a fighter still in an earlier bout holds
    // this one back, and the Lice sits idle until they are out of it. This
    // is a floor, not a rest — see `midRestMinutes`.
    const length = match.estimatedDurationMinutes * 60_000;
    const earliest = Math.max(
      notBefore,
      liceNextFree[clock] ?? startTime,
      fighterNextFree[match.redSideId] ?? startTime,
      fighterNextFree[match.blueSideId] ?? startTime,
      ...(match.fedBy ?? []).map(
        // A feeder of another bar that has started: the final after its semi-finals.
        (id) => endOf.get(id) ?? held.byMatch.get(id)?.endMs ?? startTime,
      ),
    );
    const start = held.firstFree(earliest, length, [liceId, match.redSideId, match.blueSideId]);
    const end = start + length;

    scheduledMatches.push({
      matchId: match.id,
      liceId,
      scheduledAt: new Date(start).toISOString(),
      estimatedEndAt: new Date(end).toISOString(),
    });

    const keys = [match.id, match.redSideId, match.blueSideId];
    const behind = [...keys, ...(match.fedBy ?? [])].some((k) => behindPin.has(k));
    if (behind) keys.forEach((k) => behindPin.add(k));
    else liceNextFree[clock] = end + transition + rest;
    if (begun || behind)
      held.hold(liceId, { startMs: start - transition, endMs: end + transition + rest });
    fighterNextFree[match.redSideId] = end;
    fighterNextFree[match.blueSideId] = end;
    endOf.set(match.id, end);
  }

  // Compute load balance
  const liceLoad: Record<string, number> = {};
  for (const lice of lices) liceLoad[lice.id] = 0;
  for (const sm of scheduledMatches) {
    liceLoad[sm.liceId] = (liceLoad[sm.liceId] ?? 0) + 1;
  }

  const loads = Object.values(liceLoad);
  const maxLoad = Math.max(...loads);
  const minLoad = Math.min(...loads);
  const imbalancePercent = maxLoad > 0 ? Math.round(((maxLoad - minLoad) / maxLoad) * 100) : 0;

  return { scheduledMatches, liceLoad, imbalancePercent, unscheduled };
}
