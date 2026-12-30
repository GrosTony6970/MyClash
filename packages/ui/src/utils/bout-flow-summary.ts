/** What the finished points of a bout-flow chart say: its lead, its runs, its x axis. Pure. */
import type { BoutFlowPoint, BoutFlowSeries } from './bout-flow';

/** Lead changes + the longest single-side scoring run, from the finished series. */
export function summarise(
  points: BoutFlowPoint[],
): Pick<BoutFlowSeries, 'leadChanges' | 'longestRun'> {
  let leadChanges = 0;
  let leader: 'red' | 'blue' | null = null;
  let bestSide: 'red' | 'blue' | null = null;
  let bestRun = 0;
  let runSide: 'red' | 'blue' | null = null;
  let run = 0;

  points.forEach((p, i) => {
    // A tie holds the previous leader rather than clearing it: levelling the
    // score is not yet a change of lead, taking it back in front is.
    const next = p.red > p.blue ? 'red' : p.blue > p.red ? 'blue' : leader;
    if (next && leader && next !== leader) leadChanges += 1;
    leader = next;
    if (i === 0) return;

    const prev = points[i - 1]!;
    const redGain = p.red - prev.red;
    const blueGain = p.blue - prev.blue;
    if (redGain > 0 && blueGain > 0) {
      // Both scored (a full afterblow) — nobody's run survives that.
      run = 0;
      runSide = null;
      return;
    }
    const gainer = redGain > 0 ? 'red' : blueGain > 0 ? 'blue' : null;
    if (!gainer) return;
    run =
      gainer === runSide
        ? run + (gainer === 'red' ? redGain : blueGain)
        : gainer === 'red'
          ? redGain
          : blueGain;
    runSide = gainer;
    if (run > bestRun) {
      bestRun = run;
      bestSide = gainer;
    }
  });

  return {
    leadChanges,
    longestRun: bestSide && bestRun > 0 ? { side: bestSide, points: bestRun } : null,
  };
}

/**
 * 'time' needs a clock reading on every event and more than one distinct value
 * — a bout scored with the clock stopped would otherwise stack at x=0.
 */
export function resolveAxis(points: BoutFlowPoint[]): 'time' | 'index' {
  const scored = points.filter((p) => p.kind !== 'origin');
  const timed =
    scored.length > 0 &&
    scored.every((p) => p.elapsedMs !== null) &&
    new Set(scored.map((p) => p.elapsedMs)).size > 1;
  return timed ? 'time' : 'index';
}
