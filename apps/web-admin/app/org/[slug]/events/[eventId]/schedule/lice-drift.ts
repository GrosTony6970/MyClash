/**
 * How late (or early) each Lice runs against its plan. The bout on it now says so (how late it
 * started); otherwise the last one fought (how late it ended). A Lice with nothing started is left
 * out. Positive = late, negative = ahead.
 *
 * Late, the bouts that still wait have the last word: once "+N" or "Running late" has moved them,
 * the plan holds again, and the same delay must not be offered twice. So the delay is never more
 * than what the plan still lacks, and a Lice where nothing waits has none to catch up.
 *
 * Pure: no React, no I/O. A heuristic: `durationMinutes` is the planned slot.
 */
import { isLiveStatus } from '@myclash/types';

export interface DriftMatch {
  liceId: string | null;
  scheduledAt: string | null;
  startedAt: string | null;
  endedAt: string | null;
  status: string;
  durationMinutes: number;
  /** The name its card shows (`roundCode || matchNumberLabel`), never the stored label alone. */
  cardLabel: string;
}

export interface LiceDrift {
  /** How late the next bout to be fought is. */
  driftMin: number;
  /** How far "+N" pushes. Less than `driftMin` when a pause of the plan takes some of it back. */
  pushMin: number;
  basisLabel: string;
  /** A bout planned from now on is late too. "Running late" moves those, and no earlier one. */
  reachesDay: boolean;
}

const MINUTE_MS = 60_000;
/**
 * Past this, bouts are not late or ahead: they were fought on another day than the planned one. A
 * rehearsal weeks before the Event read "▼ 212904m ahead" on every Lice (UX U47).
 */
const OTHER_DAY_MS = 12 * 60 * MINUTE_MS;
const startOf = (m: DriftMatch) => Date.parse(m.scheduledAt!);
const lengthOf = (m: DriftMatch) => m.durationMinutes * MINUTE_MS;

/** The bout the delay is measured on, its delay, and when its Lice is free again. */
function measure(list: DriftMatch[]) {
  const running = list
    .filter((m) => isLiveStatus(m.status) && m.startedAt)
    .sort((a, b) => startOf(b) - startOf(a))[0];
  if (running) {
    const startedMs = Date.parse(running.startedAt!);
    const freeMs = startedMs + lengthOf(running);
    return { basis: running, delayMs: startedMs - startOf(running), freeMs };
  }
  const completed = list
    .filter((m) => m.status === 'completed' && m.endedAt)
    .sort((a, b) => Date.parse(b.endedAt!) - Date.parse(a.endedAt!))[0];
  if (!completed) return null;
  const freeMs = Date.parse(completed.endedAt!);
  return { basis: completed, delayMs: freeMs - startOf(completed) - lengthOf(completed), freeMs };
}

/**
 * How late the plan still is for the bouts that wait after `basis`, fought one after the other from
 * `freeMs`: the first of them (`nextMs`), and the first one planned from now on (`lateMs`; the last
 * one, when none is), which is what a push moves. Null when none waits.
 */
function stillLate(list: DriftMatch[], basis: DriftMatch, freeMs: number, nowMs: number) {
  const inOrder = [...list].sort((a, b) => startOf(a) - startOf(b));
  const waiting = inOrder.filter((m) => m.status === 'scheduled' && startOf(m) > startOf(basis));
  if (waiting.length === 0) return null;
  const next = waiting.find((m) => startOf(m) >= nowMs);
  const read = next ?? waiting.at(-1)!;
  // The gap the plan leaves between two bouts: the smallest one. Not read before the two bouts a
  // catch-up moves away from the one before them.
  const gaps = inOrder.flatMap((m, i) => {
    const before = inOrder[i - 1];
    if (!before || m === waiting[0] || m === read) return [];
    return [startOf(m) - startOf(before) - lengthOf(before)];
  });
  const gapMs = gaps.length > 0 ? Math.max(0, Math.min(...gaps)) : 0;
  let startMs = freeMs + gapMs;
  for (const m of waiting.slice(0, waiting.indexOf(read))) startMs += lengthOf(m) + gapMs;
  return {
    nextMs: freeMs + gapMs - startOf(waiting[0]!),
    lateMs: startMs - startOf(read),
    reachesDay: next !== undefined,
  };
}

export function computeLiceDrift(matches: DriftMatch[], nowMs: number): Map<string, LiceDrift> {
  const byLice = new Map<string, DriftMatch[]>();
  for (const m of matches) {
    if (!m.liceId || !m.scheduledAt) continue;
    byLice.set(m.liceId, [...(byLice.get(m.liceId) ?? []), m]);
  }

  const out = new Map<string, LiceDrift>();
  for (const [liceId, list] of byLice) {
    const measured = measure(list);
    if (!measured) continue;
    const { basis, delayMs, freeMs } = measured;
    if (Math.abs(delayMs) > OTHER_DAY_MS) continue;
    const say = (ms: number, pushMs: number, reachesDay: boolean) =>
      out.set(liceId, {
        driftMin: Math.round(ms / MINUTE_MS),
        pushMin: Math.round(pushMs / MINUTE_MS),
        basisLabel: basis.cardLabel,
        reachesDay,
      });
    if (delayMs <= 0) {
      say(delayMs, 0, false);
      continue;
    }
    const still = stillLate(list, basis, freeMs, nowMs);
    const atMost = (ms: number) => Math.max(0, Math.min(delayMs, ms));
    if (still) say(atMost(still.nextMs), atMost(still.lateMs), still.reachesDay);
  }
  return out;
}
